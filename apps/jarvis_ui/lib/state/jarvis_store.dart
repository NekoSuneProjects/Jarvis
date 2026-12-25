import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../api/jarvis_client.dart';
import 'app_browser.dart';
import 'sounds.dart';
import '../theme/hud.dart';
import '../widgets/arc_reactor.dart';

class ChatMessage {
  ChatMessage(this.user, this.text, {DateTime? at}) : at = at ?? DateTime.now();

  final bool user;
  final String text;
  final DateTime at;
}

class ActivityEntry {
  ActivityEntry(this.text, {this.color = Hud.cyan, DateTime? at})
      : at = at ?? DateTime.now();

  final String text;
  final Color color;
  final DateTime at;
}

class PopupAction {
  const PopupAction(this.label, this.onPressed, {this.color = Hud.cyan});

  final String label;
  final Future<void> Function() onPressed;
  final Color color;
}

/// A holographic pop-up window, like the ones Jarvis throws up in the films.
class HudPopup {
  HudPopup({
    required this.title,
    required this.body,
    this.icon = Icons.info_outline,
    this.color = Hud.cyan,
    this.actions = const [],
    this.duration = const Duration(seconds: 7),
    this.typewriter = false,
  }) : id = _next++;

  static int _next = 0;
  final int id;
  final String title;
  final String body;
  final IconData icon;
  final Color color;
  final List<PopupAction> actions;

  /// Null keeps it until it is closed.
  final Duration? duration;
  final bool typewriter;
}

class JarvisStore extends ChangeNotifier {
  JarvisStore(this.client);

  /// Interface sound effects and the start-up music and greeting.
  late final JarvisSounds sounds = JarvisSounds(client);

  final JarvisClient client;

  /// The browser built into the app.
  late final browser = AppBrowser(client);

  /// Music playing in other apps on the Core's computer.
  Map<String, dynamic>? nowPlaying;
  DateTime? nowPlayingAt;
  bool _nowPlayingBusy = false;
  Timer? _nowPlayingTimer;

  Map<String, dynamic>? health;
  Map<String, dynamic>? live;
  Map<String, dynamic>? media;
  Map<String, dynamic>? security;
  Map<String, dynamic>? voiceInfo;

  /// {active, model, profiles, presets} from /api/v1/ai/profiles.
  Map<String, dynamic>? aiProfiles;

  /// The voice satellite the Core runs on this computer.
  Map<String, dynamic>? localSatellite;

  /// Microphones for the local satellite: {microphones: [...], chosen: index or null}.
  Map<String, dynamic>? satelliteMics;

  /// Speech recognition models for the local satellite: {models: [...], chosen: id}.
  Map<String, dynamic>? speechModels;

  /// Twitch and Kick channels, OBS, live chat and alerts, for the Stream panel.
  Map<String, dynamic>? streaming;

  /// Goes up each time the core's .env changes, so the Core Settings page reloads.
  int coreSettingsVersion = 0;
  List<dynamic> providers = [];
  List<dynamic> integrations = [];
  List<dynamic> accounts = [];
  List<dynamic> timers = [];
  List<dynamic> alarms = [];
  List<dynamic> reminders = [];
  List<dynamic> notifications = [];
  List<dynamic> devices = [];
  List<dynamic> approvals = [];
  List<dynamic> routines = [];
  List<dynamic> haStates = [];

  final history = <String, List<double>>{
    'cpu': [],
    'memory': [],
    'gpu': [],
    'networkIn': [],
    'networkOut': [],
  };

  final messages = <ChatMessage>[];
  final activity = <ActivityEntry>[];
  final popups = <HudPopup>[];

  JarvisState state = JarvisState.idle;
  bool eventsLive = false;
  bool chatting = false;
  String? error;
  String statusLine = 'Initialising systems...';

  StreamSubscription<dynamic>? _events;
  Timer? _eventsRetry;
  Timer? _slow;
  Timer? _fast;
  bool _disposed = false;

  bool get online => health?['ok'] == true;

  /// GitHub Releases check from the Core: {current, latest, available, url, asset, ...}.
  Map<String, dynamic>? update;
  Timer? _updateTimer;
  String? _announcedUpdate;

  Future<void> checkUpdates({bool force = false}) async {
    final result = await _try(
        () => client.getJson('/api/v1/updates${force ? '?refresh=1' : ''}'));
    if (result == null) return;
    update = result;
    final latest = result['latest']?.toString();
    if (result['available'] == true &&
        latest != null &&
        latest != _announcedUpdate) {
      _announcedUpdate = latest;
      showPopup(HudPopup(
          title: 'Update available',
          body:
              'NekoSune Jarvis $latest is out (you have ${result['current']}). Use the update button at the top to get it.',
          icon: Icons.system_update_alt,
          color: Hud.amber,
          duration: const Duration(seconds: 12)));
    }
    _changed();
  }

  Future<void> setUpdateChecks(bool enabled) async {
    try {
      update = await client
          .postJson('/api/v1/updates/settings', {'enabled': enabled});
      _changed();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Updates',
          body: '$e',
          icon: Icons.error_outline,
          color: Hud.red));
    }
  }

  bool get emergency => security?['emergencyStop'] == true;
  int get unread =>
      notifications.where((n) => n['read'] != true && n['read'] != 1).length;

  void start() {
    refresh();
    pollLive();
    _connectEvents();
    _slow = Timer.periodic(const Duration(seconds: 20), (_) => refresh());
    _fast = Timer.periodic(const Duration(seconds: 2), (_) => pollLive());
    pollNowPlaying();
    _nowPlayingTimer =
        Timer.periodic(const Duration(seconds: 5), (_) => pollNowPlaying());
    browser.start();
    // The Core caches the GitHub answer, so this only reads it.
    Future<void>.delayed(const Duration(seconds: 40), checkUpdates);
    _updateTimer =
        Timer.periodic(const Duration(minutes: 30), (_) => checkUpdates());
  }

  Future<void> pollNowPlaying() async {
    if (_nowPlayingBusy) return;
    _nowPlayingBusy = true;
    final result = await _try(client.nowPlaying);
    _nowPlayingBusy = false;
    if (result == null) return;
    nowPlaying = result;
    nowPlayingAt = DateTime.now();
    _changed();
  }

  Future<void> nowPlayingAction(String action) async {
    final result = await _try(() => client.nowPlayingAction(action));
    if (result != null && result['ok'] != true) {
      showPopup(HudPopup(
          title: 'Media control',
          body: result['error']?.toString() ?? 'The player did not respond',
          color: Hud.amber,
          icon: Icons.music_off_outlined));
    }
    // Players take a moment to report the change.
    Timer(const Duration(milliseconds: 700), pollNowPlaying);
  }

  @override
  void dispose() {
    _disposed = true;
    _updateTimer?.cancel();
    sounds.dispose();
    _events?.cancel();
    _eventsRetry?.cancel();
    _slow?.cancel();
    _fast?.cancel();
    _nowPlayingTimer?.cancel();
    browser.dispose();
    super.dispose();
  }

  /// Reloads the AI profiles and providers, after a switch or a save.
  Future<void> refreshAi() async {
    aiProfiles = await _try(client.aiProfiles) ?? aiProfiles;
    final info = await _try(client.aiProviders);
    providers = info?['providers'] as List<dynamic>? ?? providers;
    health = await _try(client.health) ?? health;
    final version = health?['version'];
    if (version is String) ArcReactor.current = version;
    _changed();
  }

  /// The AI used when the active one fails or runs out of time (null: none).
  Future<void> setAiBackup(String? id) async {
    try {
      await client.postJson('/api/v1/ai/backup', {'id': id});
      await refreshAi();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Could not set the backup AI',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
  }

  Future<void> activateAiProfile(String id) async {
    try {
      await client.activateAiProfile(id);
      await refreshAi();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Could not switch AI',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
  }

  Future<void> loadSatelliteMics() async {
    satelliteMics = await _try(client.satelliteMicrophones) ?? satelliteMics;
    speechModels = await _try(client.satelliteSpeechModels) ?? speechModels;
    _changed();
  }

  Future<void> refreshStreaming() async {
    streaming = await _try(client.streamingStatus) ?? streaming;
    _changed();
  }

  Future<void> saveStreamingSettings(Map<String, dynamic> body) async {
    try {
      await client.saveStreamingSettings(body);
    } catch (e) {
      showPopup(HudPopup(
          title: 'Stream settings',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
    await refreshStreaming();
  }

  Timer? _streamRefresh;

  /// auto, cuda or cpu: where the Whisper models run.
  Future<void> setSatelliteSpeechAccel(String accel) async {
    try {
      localSatellite = await client.setSatelliteSpeechAccel(accel);
      speechModels = {...?speechModels, 'accel': accel};
      log('Speech recognition now runs on: $accel');
      _changed();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Speech recognition',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
  }

  Future<void> setSatelliteSpeechModel(String model) async {
    try {
      localSatellite = await client.setSatelliteSpeechModel(model);
      speechModels = {...?speechModels, 'chosen': model};
      log('Speech recognition model changed to $model');
      showPopup(HudPopup(
          title: 'Speech recognition',
          body:
              'Restarting "Hey Jarvis". A new model downloads first, which can take a few minutes.',
          icon: Icons.download_outlined,
          color: Hud.cyan));
      _changed();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Speech recognition',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
  }

  Future<void> setSatelliteMicrophone(int? device) async {
    try {
      localSatellite = await client.setSatelliteMicrophone(device);
      satelliteMics = {...?satelliteMics, 'chosen': device};
      log('Wake word microphone changed');
      _changed();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Microphone',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
  }

  Future<void> localSatelliteAction(String action) async {
    try {
      localSatellite = await client.localSatelliteAction(action);
      _changed();
    } catch (e) {
      showPopup(HudPopup(
          title: 'Voice satellite',
          body: e.toString(),
          color: Hud.red,
          icon: Icons.error_outline));
    }
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  Future<T?> _try<T>(Future<T> Function() call) async {
    try {
      return await call();
    } catch (_) {
      return null;
    }
  }

  Future<void> refresh() async {
    try {
      health = await client.health();
      error = null;
      if (statusLine.startsWith('Initialising') ||
          statusLine.startsWith('Core')) {
        statusLine = 'Ready to help.';
      }
    } catch (e) {
      health = null;
      error = e.toString();
      statusLine = 'Core offline: retrying...';
      _changed();
      return;
    }
    // Each panel fills in as soon as its own answer arrives, so one slow
    // request (such as the voice check) does not hold up the others.
    Future<void> load<T>(
        Future<T> Function() call, void Function(T value) apply) async {
      final value = await _try(call);
      if (value == null) return;
      apply(value);
      _changed();
    }

    await Future.wait([
      load(client.integrations, (v) => integrations = v),
      load(client.accounts, (v) => accounts = v),
      load(client.timers, (v) => timers = v),
      load(client.alarms, (v) => alarms = v),
      load(client.reminders, (v) => reminders = v),
      load(client.notifications, (v) => notifications = v),
      load(client.devices, (v) => devices = v),
      load(client.approvals, (v) => approvals = v),
      load(client.routines, (v) => routines = v),
      load(client.aiProviders,
          (v) => providers = v['providers'] as List<dynamic>? ?? providers),
      load(client.securityStatus, (v) => security = v),
      load(client.mediaStatus, (v) => media = v),
      load(client.homeAssistantStates, (v) => haStates = v),
      load(client.voice, (v) => voiceInfo = v),
      load(client.aiProfiles, (v) => aiProfiles = v),
      load(client.streamingStatus, (v) => streaming = v),
      load(client.localSatellite, (v) {
        localSatellite = v;
        if (satelliteMics == null) unawaited(loadSatelliteMics());
      }),
      _loadActivity(),
    ]);
  }

  Future<void> _loadActivity() async {
    if (activity.isEmpty) {
      final audit = await _try(() => client.audit(limit: 15));
      for (final entry in (audit ?? []).reversed) {
        activity.insert(
          0,
          ActivityEntry(
            _describeAudit(entry),
            at: DateTime.tryParse(entry['at']?.toString() ?? '')?.toLocal(),
          ),
        );
      }
    }
    _changed();
  }

  bool _liveBusy = false;

  Future<void> pollLive() async {
    if (_liveBusy) return;
    _liveBusy = true;
    final sample = await _try(client.monitorLive);
    _liveBusy = false;
    if (sample == null) return;
    live = sample;
    for (final key in history.keys) {
      final value = (sample[key] as num?)?.toDouble();
      if (value == null) continue;
      final list = history[key]!;
      list.add(value);
      if (list.length > 40) list.removeAt(0);
    }
    _changed();
  }

  String _describeAudit(dynamic entry) {
    final action = entry['action']?.toString() ?? '';
    if (action.startsWith('tool:')) return 'Ran ${action.substring(5)}';
    if (action.startsWith('routine.run:')) {
      return 'Routine: ${action.substring(12)}';
    }
    return '${entry['actor']}: ${action.replaceAll('.', ' ')}';
  }

  void log(String text, {Color color = Hud.cyan}) {
    activity.insert(0, ActivityEntry(text, color: color));
    if (activity.length > 60) activity.removeLast();
    _changed();
  }

  // ------------------------------------------------------------ pop-ups

  void showPopup(HudPopup popup) {
    sounds.play(popup.color == Hud.red ? 'error' : 'notify', gain: 0.8);
    popups.add(popup);
    if (popups.length > 4) popups.removeAt(0);
    _changed();
    final duration = popup.duration;
    if (duration != null) {
      Timer(duration, () => closePopup(popup.id));
    }
  }

  void closePopup(int id) {
    popups.removeWhere((p) => p.id == id);
    _changed();
  }

  // ------------------------------------------------------------ live events

  void _eventsLost() {
    eventsLive = false;
    _changed();
    _eventsRetry?.cancel();
    _eventsRetry = Timer(const Duration(seconds: 3), () {
      if (_disposed) return;
      _events?.cancel();
      _connectEvents();
      refresh();
    });
  }

  void _connectEvents() {
    try {
      final channel = client.events();
      _events = channel.stream.listen(
        (raw) {
          final event = jsonDecode(raw.toString()) as Map<String, dynamic>;
          _onEvent(event['type']?.toString() ?? '', event['payload']);
        },
        onError: (Object e) => _eventsLost(),
        onDone: _eventsLost,
      );
      eventsLive = true;
    } catch (e) {
      error = e.toString();
      _eventsLost();
    }
  }

  void _onEvent(String type, dynamic payload) {
    final data =
        payload is Map<String, dynamic> ? payload : <String, dynamic>{};
    String name(Map<String, dynamic> item) =>
        (item['name'] ?? item['label'] ?? item['title'] ?? item['text'] ?? '')
            .toString();

    switch (type) {
      case 'update.available':
        checkUpdates();
      case 'browser.show':
        browser.show(
            target: data['url']?.toString(),
            navigate: data['navigate'] == true || data['attached'] != true);
      case 'game.command':
        final pressed = data['pressed']?.toString();
        showPopup(HudPopup(
          title: data['ok'] == true ? 'Game command' : 'Game command not sent',
          body: [
            data['reply']?.toString() ?? '',
            if (pressed != null) 'Keys: $pressed',
          ].where((s) => s.isNotEmpty).join('\n'),
          icon: Icons.sports_esports,
          color: data['ok'] == true ? Hud.cyan : Hud.amber,
          duration: const Duration(seconds: 5),
        ));
      case 'computer.step':
        final action = data['action'];
        final kind = action is Map ? action['action']?.toString() ?? '' : '';
        final note = data['note']?.toString() ?? '';
        showPopup(HudPopup(
          title: 'PC control · step ${data['step']}',
          body: [kind, note].where((s) => s.isNotEmpty).join(' · '),
          icon: Icons.mouse_outlined,
          duration: const Duration(seconds: 4),
        ));
      case 'dev.fix.round':
        showPopup(HudPopup(
          title: 'Fixing build · round ${data['round']}',
          body:
              '${data['errors']} errors, ${data['edits']} edits in ${data['project']}',
          icon: Icons.build_outlined,
          duration: const Duration(seconds: 6),
        ));
      case 'ai.switched':
        log('AI switched to ${data['label'] ?? data['id']}');
        showPopup(HudPopup(
            title: 'AI provider switched',
            body:
                [data['label'], data['model']].whereType<Object>().join(' · '),
            icon: Icons.psychology_outlined));
        refreshAi();
      case 'voice.satellite.level':
        localSatellite = {...?localSatellite, 'level': data};
      case 'voice.satellite':
        localSatellite = {...?localSatellite, ...data};
        if (data['state'] == 'error') {
          showPopup(HudPopup(
              title: 'Voice satellite',
              body: data['detail']?.toString() ?? 'Stopped',
              color: Hud.red,
              icon: Icons.mic_off_outlined,
              duration: null));
        }
      case 'voice.listening':
        if (state != JarvisState.listening) sounds.play('listen');
        state = JarvisState.listening;
        statusLine = 'Listening...';
      case 'voice.thinking':
        state = JarvisState.thinking;
        statusLine = 'Thinking...';
      case 'voice.speaking':
        state = JarvisState.speaking;
      case 'voice.idle':
        state = JarvisState.idle;
        statusLine = 'Ready to help.';
      case 'voice.transcript':
        messages.add(ChatMessage(true, data['text']?.toString() ?? ''));
        showPopup(HudPopup(
          title: 'Voice command',
          body: '"${data['text']}"',
          icon: Icons.mic,
          color: const Color(0xFF3DFFD0),
          duration: const Duration(seconds: 5),
        ));
      case 'voice.reply':
        messages.add(ChatMessage(false, data['text']?.toString() ?? ''));
        state = JarvisState.speaking;
        showPopup(HudPopup(
          title: 'JARVIS',
          body: data['text']?.toString() ?? '',
          icon: Icons.graphic_eq,
          typewriter: true,
          duration: const Duration(seconds: 12),
        ));
        Timer(const Duration(seconds: 6), () {
          if (state == JarvisState.speaking) {
            state = JarvisState.idle;
            _changed();
          }
        });
      case 'notification.created':
        final priority = data['priority']?.toString();
        showPopup(HudPopup(
          title: data['title']?.toString() ?? 'Notification',
          body: data['body']?.toString() ?? '',
          icon: Icons.notifications_active_outlined,
          color: priority == 'critical' || priority == 'high'
              ? Hud.amber
              : Hud.cyan,
        ));
        log('Notification: ${data['title'] ?? ''}');
        refresh();
      case 'approval.requested':
        approvals = [...approvals.where((a) => a['id'] != data['id']), data];
        showApproval(data);
      case 'approval.resolved':
        approvals = approvals.where((a) => a['id'] != data['id']).toList();
        popups.removeWhere((p) =>
            p.title == 'Authorisation required' &&
            p.body.contains(data['tool']?.toString() ?? '\u0000'));
      case 'timer.finished':
        showPopup(HudPopup(
          title: 'Timer complete',
          body: name(data).isEmpty
              ? 'Your timer has finished.'
              : '${name(data)} has finished.',
          icon: Icons.timer_outlined,
          color: Hud.amber,
          duration: null,
        ));
        log('Timer finished: ${name(data)}', color: Hud.amber);
        refresh();
      case 'alarm.fired':
        showPopup(HudPopup(
          title: 'Alarm',
          body: name(data).isEmpty ? 'Wake up.' : name(data),
          icon: Icons.alarm,
          color: Hud.red,
          duration: null,
          actions: [
            PopupAction(
                'Snooze 9 min',
                () => client
                    .postJson('/api/v1/alarms/snooze', {'id': data['id']})),
            PopupAction(
                'Dismiss',
                () => client
                    .postJson('/api/v1/alarms/dismiss', {'id': data['id']}),
                color: Hud.red),
          ],
        ));
      case 'reminder.fired':
        showPopup(HudPopup(
          title: 'Reminder',
          body: name(data),
          icon: Icons.event_note,
          color: Hud.amber,
          duration: const Duration(seconds: 20),
        ));
        log('Reminder: ${name(data)}', color: Hud.amber);
      case 'monitor.alert':
        showPopup(HudPopup(
          title: 'System alert',
          body: data['message']?.toString() ??
              '${data['metric']} is ${data['value']}',
          icon: Icons.warning_amber_rounded,
          color: Hud.red,
          duration: const Duration(seconds: 15),
        ));
        log('Alert: ${data['metric']}', color: Hud.red);
      case 'security.emergency_stop':
        security = {...?security, 'emergencyStop': true};
        statusLine = 'EMERGENCY STOP ENGAGED';
        showPopup(HudPopup(
          title: 'Emergency stop',
          body: 'All actions are halted until you resume.',
          icon: Icons.gpp_bad_outlined,
          color: Hud.red,
          duration: null,
        ));
      case 'security.resumed':
        security = {...?security, 'emergencyStop': false};
        statusLine = 'Systems restored.';
        showPopup(HudPopup(
          title: 'Systems restored',
          body: 'Jarvis is back online.',
          icon: Icons.verified_user_outlined,
          color: Hud.green,
        ));
      case 'tool.requested':
        statusLine = 'Running ${data['name']}...';
      case 'tool.completed':
        log('Ran ${data['name']}');
      case 'tool.failed':
        log('${data['name']} failed', color: Hud.red);
      case 'routine.completed':
        log('Routine complete: ${name(data)}', color: Hud.green);
      case 'routine.failed':
        log('Routine failed: ${name(data)}', color: Hud.red);
      case 'device.paired':
      case 'device.added':
        showPopup(HudPopup(
          title: 'Device linked',
          body: name(data).isEmpty
              ? 'A new device joined.'
              : '${name(data)} is now connected.',
          icon: Icons.devices_other,
          color: Hud.green,
        ));
        refresh();
      case 'media.state':
        media = {...?media, ...data};
      case 'stream.chat':
        final chat = {...?(streaming?['chat'] as Map<String, dynamic>?)};
        final list = [...?(chat['messages'] as List<dynamic>?), data];
        chat['messages'] =
            list.length > 60 ? list.sublist(list.length - 60) : list;
        streaming = {...?streaming, 'chat': chat};
      case 'core.settings.changed':
        coreSettingsVersion++;
        if (data['outside'] == true) {
          log('Core settings file changed. Restart the core to apply it.',
              color: Hud.amber);
        }
      case 'stream.alert':
        final alerts = [data, ...?(streaming?['alerts'] as List<dynamic>?)];
        streaming = {...?streaming, 'alerts': alerts.take(15).toList()};
        log('${data['spoken']}', color: Hud.amber);
      case 'entity.changed':
        final id = data['entityId'] ?? data['entity_id'];
        haStates = [
          for (final s in haStates)
            if (s['entity_id'] == id)
              {
                ...s as Map<String, dynamic>,
                'state': data['state'] ?? s['state']
              }
            else
              s,
        ];
      default:
        if (type.startsWith('timer.') ||
            type.startsWith('alarm.') ||
            type.startsWith('reminder.') ||
            type.startsWith('device.') ||
            type.startsWith('oauth.') ||
            type.startsWith('integration.state') ||
            type.startsWith('plugin.')) {
          refresh();
        }
        // OBS changes (scene, stream, recording) refresh the Stream panel, once per burst.
        if (type.startsWith('obs.')) {
          _streamRefresh?.cancel();
          _streamRefresh =
              Timer(const Duration(milliseconds: 400), refreshStreaming);
        }
        return _changed();
    }
    _changed();
  }

  void showApproval(Map<String, dynamic> approval) {
    final input = jsonEncode(approval['input']);
    showPopup(HudPopup(
      title: 'Authorisation required',
      body: 'Jarvis wants to run ${approval['tool']}\n'
          '${input.length > 300 ? '${input.substring(0, 300)}...' : input}',
      icon: Icons.shield_outlined,
      color: Hud.amber,
      duration: null,
      actions: [
        PopupAction('Allow once', () => resolveApproval(approval, 'once'),
            color: Hud.green),
        PopupAction('Always', () => resolveApproval(approval, 'always')),
        PopupAction('Deny', () => resolveApproval(approval, 'deny'),
            color: Hud.red),
      ],
    ));
  }

  // ------------------------------------------------------------ actions

  Future<String> send(String text) async {
    messages.add(ChatMessage(true, text));
    state = JarvisState.thinking;
    chatting = true;
    statusLine = 'Processing request...';
    _changed();
    try {
      final reply = await client.chat(text);
      messages.add(ChatMessage(false, reply.content));
      // With the browser over the page, the answer shows beside the results.
      if (browser.visible) {
        showPopup(HudPopup(
          title: 'JARVIS',
          body: reply.content,
          icon: Icons.travel_explore,
          typewriter: true,
          duration: const Duration(seconds: 30),
        ));
      }
      state = JarvisState.speaking;
      statusLine = 'Ready to help.';
      Timer(const Duration(seconds: 3), () {
        if (state == JarvisState.speaking) {
          state = JarvisState.idle;
          _changed();
        }
      });
      return reply.content;
    } catch (e) {
      messages.add(ChatMessage(false, 'Error: $e'));
      state = JarvisState.error;
      statusLine = 'Request failed.';
      Timer(const Duration(seconds: 4), () {
        if (state == JarvisState.error) {
          state = JarvisState.idle;
          _changed();
        }
      });
      return 'Error: $e';
    } finally {
      chatting = false;
      _changed();
    }
  }

  void newConversation() {
    client.newConversation();
    messages.clear();
    _changed();
  }

  Future<void> resolveApproval(dynamic approval, String decision) async {
    final id = approval['id'].toString();
    final tool = approval['tool'].toString();
    approvals = approvals.where((item) => item['id'].toString() != id).toList();
    popups.removeWhere(
        (p) => p.title == 'Authorisation required' && p.body.contains(tool));
    _changed();
    try {
      final result = await client.resolveApproval(id, decision);
      if (decision == 'deny') {
        log('Denied $tool', color: Hud.red);
      } else if (result['ok'] == true) {
        log('Approved $tool', color: Hud.green);
      } else {
        log('$tool failed: ${result['error']}', color: Hud.red);
      }
    } catch (e) {
      log('Approval failed: $e', color: Hud.red);
    }
    await refresh();
  }

  /// Runs a tool from a button. Asks for approval in a pop-up when needed.
  Future<dynamic> runTool(String name,
      [Map<String, dynamic>? input, String? label]) async {
    try {
      final result = await client.runTool(name, input);
      log(label ?? 'Ran $name');
      return result;
    } on JarvisException catch (e) {
      if (e.approval != null) {
        showApproval(e.approval!);
      } else {
        showPopup(HudPopup(
          title: 'Action failed',
          body: e.message,
          icon: Icons.error_outline,
          color: Hud.red,
        ));
      }
      return null;
    } catch (e) {
      showPopup(HudPopup(
        title: 'Action failed',
        body: e.toString(),
        icon: Icons.error_outline,
        color: Hud.red,
      ));
      return null;
    }
  }

  Future<void> mediaAction(String action) async {
    final status = await _try(() => client.mediaAction(action));
    if (status != null) media = status;
    _changed();
  }

  Future<void> emergencyStop() async {
    await _try(client.emergencyStop);
    await refresh();
  }

  Future<void> resume() async {
    await _try(client.resume);
    await refresh();
  }

  Future<void> clearNotifications() async {
    await _try(client.readAllNotifications);
    await refresh();
  }

  Future<void> toggleEntity(String entityId, bool on) async {
    try {
      await client.homeAssistantSet(entityId, on);
      log('${on ? 'Switched on' : 'Switched off'} $entityId');
      haStates = [
        for (final s in haStates)
          if (s['entity_id'] == entityId)
            {...s as Map<String, dynamic>, 'state': on ? 'on' : 'off'}
          else
            s,
      ];
      _changed();
    } on JarvisException catch (e) {
      if (e.approval != null) showApproval(e.approval!);
    } catch (_) {}
  }
}
