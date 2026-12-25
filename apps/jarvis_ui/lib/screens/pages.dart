import 'dart:convert';

import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../widgets/app_browser_view.dart';
import '../theme/hud.dart';
import 'accounts.dart';
import '../widgets/update_dialog.dart';
import '../widgets/sound_settings_dialog.dart';
import '../widgets/setup_dialog.dart';
import 'spotify.dart';
import '../widgets/arc_reactor.dart';
import '../widgets/gauges.dart';
import 'home.dart';

/// Loads a list once (and again on [reload]) and builds it.
class AsyncPanel extends StatefulWidget {
  const AsyncPanel({
    super.key,
    required this.title,
    required this.icon,
    required this.load,
    required this.builder,
    this.empty = 'Nothing here yet',
    this.actions = const [],
  });

  final String title;
  final IconData icon;
  final Future<List<dynamic>> Function() load;
  final Widget Function(
      BuildContext context, List<dynamic> items, VoidCallback reload) builder;
  final String empty;
  final List<Widget> actions;

  @override
  State<AsyncPanel> createState() => _AsyncPanelState();
}

class _AsyncPanelState extends State<AsyncPanel> {
  late Future<List<dynamic>> future = widget.load();

  void reload() => setState(() => future = widget.load());

  @override
  Widget build(BuildContext context) {
    return HudPanel(
      title: widget.title,
      icon: widget.icon,
      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
        ...widget.actions,
        IconButton(
          tooltip: 'Refresh',
          visualDensity: VisualDensity.compact,
          onPressed: reload,
          icon: const Icon(Icons.refresh, size: 18, color: Hud.dim),
        ),
      ]),
      child: FutureBuilder<List<dynamic>>(
        future: future,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(
                child:
                    CircularProgressIndicator(strokeWidth: 2, color: Hud.cyan));
          }
          if (snapshot.hasError) return HudEmpty(snapshot.error.toString());
          final items = snapshot.data ?? [];
          if (items.isEmpty) return HudEmpty(widget.empty);
          return widget.builder(context, items, reload);
        },
      ),
    );
  }
}

class HudRow extends StatelessWidget {
  const HudRow({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.trailing,
    this.color = Hud.cyan,
  });

  final String title;
  final String? subtitle;
  final Widget? leading;
  final Widget? trailing;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
      decoration: BoxDecoration(
        color: Hud.panelHi.withValues(alpha: .35),
        border: Border(left: BorderSide(color: color, width: 2)),
      ),
      child: Row(children: [
        if (leading != null) ...[leading!, const SizedBox(width: 12)],
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title,
                  style: const TextStyle(color: Colors.white, fontSize: 13.5)),
              if (subtitle != null && subtitle!.isNotEmpty)
                Text(subtitle!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Hud.label),
            ],
          ),
        ),
        if (trailing != null) trailing!,
      ]),
    );
  }
}

Widget twoColumns(Widget left, Widget right,
    {int leftFlex = 1, int rightFlex = 1}) {
  return LayoutBuilder(builder: (context, constraints) {
    if (constraints.maxWidth < 900) {
      return ListView(children: [
        SizedBox(height: 520, child: left),
        const SizedBox(height: 12),
        SizedBox(height: 520, child: right),
      ]);
    }
    return Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Expanded(flex: leftFlex, child: left),
      const SizedBox(width: 12),
      Expanded(flex: rightFlex, child: right),
    ]);
  });
}

String _name(dynamic item) => (item['name'] ??
        item['label'] ??
        item['title'] ??
        item['text'] ??
        item['id'] ??
        '')
    .toString();

// ------------------------------------------------------------ assistant

class AssistantPage extends StatefulWidget {
  const AssistantPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<AssistantPage> createState() => _AssistantPageState();
}

class _AssistantPageState extends State<AssistantPage> {
  final input = TextEditingController();
  final scroll = ScrollController();

  JarvisStore get store => widget.store;

  @override
  void dispose() {
    input.dispose();
    scroll.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final text = input.text.trim();
    if (text.isEmpty) return;
    input.clear();
    final future = store.send(text);
    _toBottom();
    await future;
    _toBottom();
  }

  void _toBottom() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (scroll.hasClients) {
          scroll.animateTo(scroll.position.maxScrollExtent,
              duration: const Duration(milliseconds: 300),
              curve: Curves.easeOut);
        }
      });

  @override
  Widget build(BuildContext context) {
    final chat = HudPanel(
      title: 'Assistant',
      icon: Icons.chat_bubble_outline,
      trailing: HudButton(
          label: 'New conversation',
          dense: true,
          icon: Icons.add,
          onPressed: store.newConversation),
      child: Column(children: [
        SizedBox(
            height: 90,
            child: Row(children: [
              SizedBox(
                  width: 90,
                  child: ArcReactor(state: store.state, version: '')),
              const SizedBox(width: 14),
              Text(store.state.label,
                  style: TextStyle(color: store.state.color, fontSize: 16)),
            ])),
        Expanded(
          child: store.messages.isEmpty
              ? const HudEmpty(
                  'Ask me anything. I can search, control your home, play music, manage files and more.')
              : ListView.builder(
                  controller: scroll,
                  itemCount: store.messages.length,
                  itemBuilder: (context, i) {
                    final m = store.messages[i];
                    return Align(
                      alignment:
                          m.user ? Alignment.centerRight : Alignment.centerLeft,
                      child: Container(
                        constraints: const BoxConstraints(maxWidth: 680),
                        margin: const EdgeInsets.symmetric(vertical: 5),
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: m.user
                              ? Hud.blue.withValues(alpha: .22)
                              : Hud.panelHi.withValues(alpha: .6),
                          border: Border.all(
                              color: (m.user ? Hud.blue : Hud.cyan)
                                  .withValues(alpha: .45)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                                m.user
                                    ? 'YOU · ${clockTime(m.at)}'
                                    : 'JARVIS · ${clockTime(m.at)}',
                                style: TextStyle(
                                    color: m.user ? Hud.dim : Hud.cyan,
                                    fontSize: 10.5,
                                    letterSpacing: 1.5)),
                            const SizedBox(height: 4),
                            SelectableText(m.text,
                                style: const TextStyle(
                                    color: Hud.text, height: 1.4)),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: input,
          enabled: !store.chatting,
          onSubmitted: (_) => _send(),
          style: const TextStyle(color: Hud.text),
          decoration: InputDecoration(
            hintText:
                store.chatting ? 'Jarvis is thinking...' : 'Ask Jarvis...',
            prefixIcon: const Icon(Icons.chevron_right, color: Hud.cyan),
            suffixIcon: IconButton(
                onPressed: store.chatting ? null : _send,
                icon: const Icon(Icons.send, color: Hud.cyan)),
          ),
        ),
      ]),
    );

    final side = HudPanel(
      title: 'Pending & Scheduled',
      icon: Icons.pending_actions,
      child: ListView(children: [
        if (store.approvals.isNotEmpty) ...[
          Text('AWAITING APPROVAL',
              style: Hud.label.copyWith(color: Hud.amber)),
          const SizedBox(height: 6),
          for (final a in store.approvals)
            HudRow(
              title: a['tool'].toString(),
              subtitle: jsonEncode(a['input']),
              color: Hud.amber,
              trailing: Wrap(spacing: 4, children: [
                IconButton(
                    tooltip: 'Allow once',
                    onPressed: () => store.resolveApproval(a, 'once'),
                    icon: const Icon(Icons.check, color: Hud.green, size: 18)),
                IconButton(
                    tooltip: 'Deny',
                    onPressed: () => store.resolveApproval(a, 'deny'),
                    icon: const Icon(Icons.close, color: Hud.red, size: 18)),
              ]),
            ),
          const SizedBox(height: 10),
        ],
        _list('TIMERS', store.timers, Icons.timer_outlined),
        _list('ALARMS', store.alarms, Icons.alarm),
        _list('REMINDERS', store.reminders, Icons.event_note),
      ]),
    );
    return twoColumns(chat, side, leftFlex: 5, rightFlex: 2);
  }

  Widget _list(String title, List<dynamic> items, IconData icon) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: Hud.label.copyWith(letterSpacing: 1.5)),
          const SizedBox(height: 6),
          if (items.isEmpty)
            const Text('None',
                style: TextStyle(color: Hud.faint, fontSize: 12)),
          for (final item in items.take(6))
            HudRow(
              title: _name(item),
              subtitle: (item['endsAt'] ??
                      item['dueAt'] ??
                      item['time'] ??
                      item['due_at'] ??
                      '')
                  .toString(),
              leading: Icon(icon, size: 16, color: Hud.cyan),
            ),
        ]),
      );
}

// ------------------------------------------------------------ voice

class VoicePage extends StatefulWidget {
  const VoicePage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<VoicePage> createState() => _VoicePageState();
}

class _VoicePageState extends State<VoicePage> {
  final phrase =
      TextEditingController(text: 'Good evening. All systems are online.');

  @override
  void initState() {
    super.initState();
    // Fresh microphones and speech models each visit (new ones appear after a Core update).
    widget.store.loadSatelliteMics();
  }

  @override
  void dispose() {
    phrase.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    final providers = store.voiceInfo?['providers'] as List<dynamic>? ?? [];
    final satellites = store.devices
        .where((d) => '${d['kind']} ${d['type']} ${d['name']}'
            .toLowerCase()
            .contains('satellite'))
        .toList();
    final core = HudPanel(
      title: 'Voice Control',
      icon: Icons.mic_none,
      child: Column(children: [
        Expanded(child: ArcReactor(state: store.state)),
        SizedBox(height: 50, child: VoiceWave(state: store.state)),
        const SizedBox(height: 8),
        Text(store.state.label,
            style: TextStyle(color: store.state.color, fontSize: 16)),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(
            child: TextField(
              controller: phrase,
              style: const TextStyle(color: Hud.text),
              decoration: const InputDecoration(
                  hintText: 'Text for Jarvis to say out loud'),
            ),
          ),
          const SizedBox(width: 8),
          HudButton(
            label: 'Speak',
            icon: Icons.record_voice_over_outlined,
            onPressed: () async {
              try {
                await store.client.speak(phrase.text);
                store.log('Spoke: ${phrase.text}');
              } catch (e) {
                store.showPopup(HudPopup(
                    title: 'Speech failed',
                    body: e.toString(),
                    color: Hud.red,
                    icon: Icons.error_outline));
              }
            },
          ),
        ]),
      ]),
    );
    final info = HudPanel(
      title: 'Voices & Satellites',
      icon: Icons.speaker_group_outlined,
      child: ListView(children: [
        Text('TEXT-TO-SPEECH', style: Hud.label.copyWith(letterSpacing: 1.5)),
        const SizedBox(height: 6),
        for (final p in providers)
          HudRow(
            title: p['id'].toString(),
            subtitle: [
              p['available'] == true ? 'available' : 'unavailable',
              if (p['offline'] == true) 'offline'
            ].join(' · '),
            leading: StatusDot(p['available'] == true ? Hud.green : Hud.faint),
          ),
        if (providers.isEmpty)
          const Text('No voice information',
              style: TextStyle(color: Hud.faint)),
        const SizedBox(height: 14),
        Text('THIS COMPUTER (HEY JARVIS)',
            style: Hud.label.copyWith(letterSpacing: 1.5)),
        const SizedBox(height: 6),
        _localSatellite(store),
        const SizedBox(height: 14),
        Text('VOICE SATELLITES', style: Hud.label.copyWith(letterSpacing: 1.5)),
        const SizedBox(height: 6),
        for (final d in satellites)
          HudRow(
              title: _name(d),
              subtitle: d['lastSeenAt']?.toString(),
              leading: const Icon(Icons.speaker, color: Hud.cyan, size: 18)),
        if (satellites.isEmpty)
          const Text(
              'No other satellites. Run services/voice_satellite on another computer or a Pi to add one.',
              style: TextStyle(color: Hud.faint, fontSize: 12)),
        const SizedBox(height: 14),
        const Text(
            'Say "Hey Jarvis" near a satellite, or press Ctrl+Space here to type a command.',
            style: TextStyle(color: Hud.dim, fontSize: 12)),
      ]),
    );
    return twoColumns(core, info, leftFlex: 3, rightFlex: 2);
  }
}

/// The satellite the Core runs here: state, start / stop, and its last log lines.
/// Which microphone "Hey Jarvis" listens to.
Widget _micPicker(JarvisStore store) {
  final mics = (store.satelliteMics?['microphones'] as List<dynamic>?) ?? [];
  if (mics.isEmpty) return const SizedBox.shrink();
  final chosen = store.satelliteMics?['chosen'] as int?;
  return Padding(
    padding: const EdgeInsets.only(top: 4, bottom: 2),
    child: Row(children: [
      const Icon(Icons.mic_none, size: 16, color: Hud.dim),
      const SizedBox(width: 8),
      Expanded(
        child: DropdownButton<int?>(
          isExpanded: true,
          isDense: true,
          value: mics.any((m) => m['index'] == chosen) ? chosen : null,
          dropdownColor: Hud.panel,
          style: const TextStyle(color: Hud.text, fontSize: 12),
          underline: const SizedBox.shrink(),
          items: [
            DropdownMenuItem<int?>(
              value: null,
              child: Text(
                  'Windows default (${mics.firstWhere((m) => m['isDefault'] == true, orElse: () => {
                        'name': '?'
                      })['name']})',
                  overflow: TextOverflow.ellipsis),
            ),
            for (final m in mics)
              DropdownMenuItem<int?>(
                value: m['index'] as int,
                child: Text('${m['name']}', overflow: TextOverflow.ellipsis),
              ),
          ],
          onChanged: (device) => store.setSatelliteMicrophone(device),
        ),
      ),
    ]),
  );
}

/// Which speech recognition model turns what you say into text.
Widget _speechModelPicker(JarvisStore store) {
  final models = (store.speechModels?['models'] as List<dynamic>?) ?? [];
  if (models.isEmpty) return const SizedBox.shrink();
  final chosen = '${store.speechModels?['chosen']}';
  final current =
      models.firstWhere((m) => m['id'] == chosen, orElse: () => models.first);
  return Padding(
    padding: const EdgeInsets.only(top: 4, bottom: 2),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        const Icon(Icons.record_voice_over_outlined, size: 16, color: Hud.dim),
        const SizedBox(width: 8),
        Expanded(
          child: DropdownButton<String>(
            isExpanded: true,
            isDense: true,
            value: models.any((m) => m['id'] == chosen) ? chosen : null,
            dropdownColor: Hud.panel,
            style: const TextStyle(color: Hud.text, fontSize: 12),
            underline: const SizedBox.shrink(),
            items: [
              for (final m in models)
                DropdownMenuItem<String>(
                  value: '${m['id']}',
                  child: Text(
                      '${m['name']}${m['recommended'] == true ? '  (recommended)' : ''}',
                      overflow: TextOverflow.ellipsis),
                ),
            ],
            onChanged: (id) {
              if (id != null && id != chosen) store.setSatelliteSpeechModel(id);
            },
          ),
        ),
      ]),
      Padding(
        padding: const EdgeInsets.only(left: 24),
        child: Text('${current['detail']}',
            style: const TextStyle(color: Hud.dim, fontSize: 11)),
      ),
      Padding(
        padding: const EdgeInsets.only(left: 24, top: 6),
        child: Row(children: [
          const Text('Runs on ',
              style: TextStyle(color: Hud.dim, fontSize: 11)),
          for (final (id, label) in const [
            ('auto', 'Auto'),
            ('cuda', 'NVIDIA GPU'),
            ('cpu', 'CPU')
          ])
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: ChoiceChip(
                label: Text(label, style: const TextStyle(fontSize: 11)),
                visualDensity: VisualDensity.compact,
                selected: '${store.speechModels?['accel'] ?? 'auto'}' == id,
                onSelected: (_) => store.setSatelliteSpeechAccel(id),
              ),
            ),
        ]),
      ),
      const Padding(
        padding: EdgeInsets.only(left: 24, top: 2),
        child: Text(
            'Auto uses an NVIDIA graphics card for the Whisper models when it can, and the CPU otherwise.',
            style: TextStyle(color: Hud.faint, fontSize: 10)),
      ),
    ]),
  );
}

/// How loud the microphone is: silence means the wrong or a muted microphone.
Widget _micLevel(dynamic level) {
  final rms = (level is Map ? level['rms'] as num? : null)?.toDouble();
  final peak = (level is Map ? level['peak'] as num? : null)?.toDouble() ?? 0;
  // Speech is roughly 0.02 to 0.2 rms; show it on a log-like scale.
  final shown = rms == null ? 0.0 : (rms * 12).clamp(0.0, 1.0);
  final hint = rms == null
      ? 'waiting for a level reading...'
      : peak < 0.002
          ? 'silent: this microphone hears nothing (muted, or the wrong one)'
          : rms < 0.004
              ? 'very quiet: speak up or raise the microphone level in Windows'
              : 'hearing sound';
  return Padding(
    padding: const EdgeInsets.only(top: 4),
    child: Row(children: [
      const Icon(Icons.graphic_eq, size: 16, color: Hud.dim),
      const SizedBox(width: 8),
      SizedBox(
        width: 140,
        child: LinearProgressIndicator(
          value: shown,
          minHeight: 6,
          color: peak < 0.002 ? Hud.red : Hud.green,
          backgroundColor: Hud.panelHi,
        ),
      ),
      const SizedBox(width: 8),
      Expanded(
          child: Text(hint,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Hud.dim, fontSize: 11))),
    ]),
  );
}

Widget _localSatellite(JarvisStore store) {
  final sat = store.localSatellite;
  if (sat == null) {
    return const Text('The Core did not report a local satellite.',
        style: TextStyle(color: Hud.faint, fontSize: 12));
  }
  final state = sat['state']?.toString() ?? 'off';
  final color = switch (state) {
    'running' => Hud.green,
    'error' => Hud.red,
    'off' => Hud.faint,
    _ => Hud.amber,
  };
  final log = (sat['log'] as List<dynamic>? ?? []).reversed.take(4).toList();
  final running =
      state == 'running' || state == 'starting' || state == 'installing';
  return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    HudRow(
      title: state.toUpperCase(),
      subtitle: [
        sat['detail'],
        if (sat['microphoneName'] != null)
          'microphone: ${sat['microphoneName']}'
        else if (sat['microphone'] != null)
          'microphone ${sat['microphone']}',
        if (sat['enabled'] == false && state == 'off')
          'not started automatically (VOICE_SATELLITE_LOCAL)',
      ].whereType<Object>().join(' · '),
      color: color,
      leading: StatusDot(color),
    ),
    _micPicker(store),
    _speechModelPicker(store),
    if (state == 'running') _micLevel(sat['level']),
    const SizedBox(height: 6),
    Wrap(spacing: 6, runSpacing: 6, children: [
      if (!running)
        HudButton(
            label: 'Start',
            icon: Icons.mic,
            dense: true,
            color: Hud.green,
            onPressed: () => store.localSatelliteAction('start')),
      if (running)
        HudButton(
            label: 'Stop',
            icon: Icons.mic_off_outlined,
            dense: true,
            color: Hud.red,
            onPressed: () => store.localSatelliteAction('stop')),
      HudButton(
          label: 'Restart',
          icon: Icons.restart_alt,
          dense: true,
          onPressed: () => store.localSatelliteAction('restart')),
    ]),
    if (log.isNotEmpty) ...[
      const SizedBox(height: 6),
      for (final line in log)
        Text(line.toString(),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
                color: Hud.faint, fontSize: 10.5, fontFamily: 'monospace')),
    ],
  ]);
}

// ------------------------------------------------------------ browser

class BrowserPage extends StatelessWidget {
  const BrowserPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) => store.browser.supported
      ? AppBrowserView(browser: store.browser)
      : BrowserWorkspace(store: store, large: true);
}

// ------------------------------------------------------------ email and calendar

class AccountsPage extends StatelessWidget {
  const AccountsPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final accounts = HudPanel(
      title: 'Connected Accounts',
      icon: Icons.mail_outline,
      child: store.accounts.isEmpty
          ? const Text('No account providers available',
              style: TextStyle(color: Hud.faint, fontSize: 12))
          : Column(children: [
              for (final a in store.accounts)
                HudRow(
                  title: a['name'].toString(),
                  subtitle: a['connected'] == true
                      ? 'connected'
                      : a['ready'] == true
                          ? 'not connected'
                          : 'needs ${(a['missing'] as List<dynamic>? ?? []).join(', ')}',
                  leading:
                      StatusDot(a['connected'] == true ? Hud.green : Hud.faint),
                  trailing: a['connected'] == true || a['ready'] == true
                      ? HudButton(
                          dense: true,
                          label:
                              a['connected'] == true ? 'Disconnect' : 'Connect',
                          color: a['connected'] == true ? Hud.red : Hud.cyan,
                          onPressed: () async {
                            try {
                              if (a['connected'] == true) {
                                await store.client
                                    .disconnectAccount(a['id'].toString());
                              } else {
                                await store.client
                                    .connectAccount(a['id'].toString());
                                store.showPopup(HudPopup(
                                  title: 'Sign-in opened',
                                  body:
                                      'Finish signing in to ${a['name']} in the browser on the computer running Jarvis.',
                                  icon: Icons.login,
                                ));
                              }
                            } catch (e) {
                              store.showPopup(HudPopup(
                                  title: 'Account',
                                  body: e.toString(),
                                  color: Hud.red));
                            }
                            await store.refresh();
                          },
                        )
                      : null,
                ),
            ]),
    );
    Widget ask(String label, IconData icon, String prompt) => Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: HudButton(
              label: label,
              icon: icon,
              onPressed: () => store.send(prompt).then((reply) {
                    store.showPopup(HudPopup(
                        title: label,
                        body: reply,
                        icon: icon,
                        typewriter: true,
                        duration: const Duration(seconds: 20)));
                  })),
        );
    final actions = HudPanel(
      title: 'Ask Jarvis',
      icon: Icons.event_note,
      child: ListView(children: [
        ask('Summarise my inbox', Icons.inbox_outlined,
            'Summarise my unread emails'),
        ask("Today's agenda", Icons.today, 'What is on my calendar today?'),
        ask('This week', Icons.date_range, 'What is on my calendar this week?'),
        ask('Draft a reply', Icons.edit_outlined,
            'Draft a reply to my most recent email'),
      ]),
    );
    final left = ListView(children: [
      accounts,
      const SizedBox(height: 12),
      MailAccountsPanel(store: store),
      const SizedBox(height: 12),
      WindowsCalendarPanel(store: store),
      const SizedBox(height: 12),
      VrchatPanel(store: store),
    ]);
    return twoColumns(left, actions, leftFlex: 3, rightFlex: 2);
  }
}

// ------------------------------------------------------------ smart home

class SmartHomePage extends StatelessWidget {
  const SmartHomePage({super.key, required this.store});

  final JarvisStore store;

  static const switchable = {
    'light',
    'switch',
    'fan',
    'input_boolean',
    'media_player'
  };

  static IconData iconFor(String domain) {
    switch (domain) {
      case 'light':
        return Icons.lightbulb_outline;
      case 'switch':
        return Icons.toggle_on_outlined;
      case 'climate':
        return Icons.thermostat;
      case 'lock':
        return Icons.lock_outline;
      case 'sensor':
      case 'binary_sensor':
        return Icons.sensors;
      case 'media_player':
        return Icons.speaker;
      case 'person':
        return Icons.person_outline;
      case 'camera':
        return Icons.videocam_outlined;
      case 'fan':
        return Icons.air;
      default:
        return Icons.device_hub;
    }
  }

  @override
  Widget build(BuildContext context) {
    final states = store.haStates.cast<Map<String, dynamic>>();
    if (states.isEmpty) {
      return const HudPanel(
        title: 'Smart Home',
        icon: Icons.house_outlined,
        child: HudEmpty(
            'Home Assistant is not connected.\nSet HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN in the Core\'s .env.'),
      );
    }
    final groups = <String, List<Map<String, dynamic>>>{};
    for (final s in states) {
      final domain = s['entity_id'].toString().split('.').first;
      if (const {
        'automation',
        'script',
        'zone',
        'sun',
        'update',
        'device_tracker'
      }.contains(domain)) {
        continue;
      }
      groups.putIfAbsent(domain, () => []).add(s);
    }
    final order = groups.keys.toList()
      ..sort((a, b) => (switchable.contains(b) ? 1 : 0)
          .compareTo(switchable.contains(a) ? 1 : 0));
    return HudPanel(
      title: 'Smart Home',
      icon: Icons.house_outlined,
      trailing: Text('${states.length} entities', style: Hud.label),
      child: ListView(children: [
        for (final domain in order) ...[
          Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 8),
            child: Text(domain.replaceAll('_', ' ').toUpperCase(),
                style: Hud.label.copyWith(letterSpacing: 2, color: Hud.cyan)),
          ),
          Wrap(spacing: 10, runSpacing: 10, children: [
            for (final s in groups[domain]!)
              SizedBox(
                width: 190,
                height: 86,
                child: HudTile(
                  active: s['state'] == 'on',
                  onTap: switchable.contains(domain)
                      ? () => store.toggleEntity(
                          s['entity_id'].toString(), s['state'] != 'on')
                      : null,
                  child: Row(children: [
                    Icon(iconFor(domain),
                        size: 26,
                        color: s['state'] == 'on' ? Hud.amber : Hud.cyan),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                              (s['attributes']?['friendly_name'] ??
                                      s['entity_id'])
                                  .toString(),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  color: Colors.white, fontSize: 12.5)),
                          Text(
                              '${s['state']}${s['attributes']?['unit_of_measurement'] ?? ''}',
                              style: TextStyle(
                                  color: s['state'] == 'unavailable'
                                      ? Hud.red
                                      : Hud.dim,
                                  fontSize: 12)),
                        ],
                      ),
                    ),
                  ]),
                ),
              ),
          ]),
        ],
      ]),
    );
  }
}

// ------------------------------------------------------------ media

class MediaPage extends StatelessWidget {
  const MediaPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      SizedBox(height: 280, child: MediaPanel(store: store)),
      const SizedBox(height: 12),
      SpotifyPanel(store: store),
      const SizedBox(height: 12),
      Expanded(
        child: AsyncPanel(
          title: 'Queue',
          icon: Icons.queue_music,
          empty: 'The queue is empty. Ask Jarvis to play something.',
          load: store.client.mediaQueue,
          builder: (context, items, _) => ListView(children: [
            for (final (i, t) in items.indexed)
              HudRow(
                title: _name(t),
                subtitle:
                    (t['artist'] ?? t['album'] ?? t['kind'] ?? '').toString(),
                leading: Text('${i + 1}'.padLeft(2, '0'),
                    style: const TextStyle(
                        color: Hud.cyan, fontFamily: 'monospace')),
              ),
          ]),
        ),
      ),
    ]);
  }
}

// ------------------------------------------------------------ system monitor

class MonitorPage extends StatelessWidget {
  const MonitorPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final live = store.live;
    double? v(String key) => (live?[key] as num?)?.toDouble();
    Widget chart(String title, String key, Color color, String value,
            {double? max}) =>
        Expanded(
          child: HudPanel(
            title: title,
            icon: Icons.timeline,
            trailing: Text(value,
                style: TextStyle(color: color, fontWeight: FontWeight.w600)),
            child: Sparkline(
                values: List.of(store.history[key]!), color: color, max: max),
          ),
        );
    return Column(children: [
      SizedBox(
        height: 190,
        child: HudPanel(
          title: live?['host'] == null
              ? 'System'
              : '${live!['host']} · ${live['platform']}',
          icon: Icons.computer,
          trailing: Text('Uptime ${formatUptime(live?['uptime'] as num?)}',
              style: Hud.label),
          child:
              Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
            RingGauge(label: 'CPU', value: v('cpu'), size: 110),
            RingGauge(label: 'RAM', value: v('memory'), size: 110),
            RingGauge(label: 'GPU', value: v('gpu'), size: 110),
            RingGauge(label: 'Disk', value: v('disk'), size: 110),
            RingGauge(
                label: 'Temp',
                value: v('temperature'),
                size: 110,
                suffix: '°',
                color: Hud.amber),
            RingGauge(
                label: 'Battery',
                value: v('battery'),
                size: 110,
                color: Hud.green),
          ]),
        ),
      ),
      const SizedBox(height: 12),
      Expanded(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          chart('CPU', 'cpu', Hud.cyan, '${v('cpu')?.round() ?? '--'}%',
              max: 100),
          const SizedBox(width: 12),
          chart('Memory', 'memory', Hud.purple,
              '${v('memory')?.round() ?? '--'}%',
              max: 100),
        ]),
      ),
      const SizedBox(height: 12),
      Expanded(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          chart('Network In', 'networkIn', Hud.cyan,
              formatRate(live?['networkIn'] as num?)),
          const SizedBox(width: 12),
          chart('Network Out', 'networkOut', Hud.green,
              formatRate(live?['networkOut'] as num?)),
          const SizedBox(width: 12),
          chart('GPU', 'gpu', Hud.amber, live?['gpuName']?.toString() ?? '--',
              max: 100),
        ]),
      ),
    ]);
  }
}

// ------------------------------------------------------------ devices

class DevicesPage extends StatelessWidget {
  const DevicesPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final agents = HudPanel(
      title: 'Jarvis Agents',
      icon: Icons.devices_outlined,
      child: store.devices.isEmpty
          ? const HudEmpty(
              'No devices paired yet.\nRun agents/node-agent on another computer to add one.')
          : ListView(children: [
              for (final d in store.devices)
                HudRow(
                  title: _name(d),
                  subtitle: [
                    d['platform'],
                    d['kind'],
                    d['lastSeenAt'] ?? d['last_seen_at']
                  ].whereType<Object>().join(' · '),
                  leading: StatusDot(
                      d['online'] == false || d['revoked'] == true
                          ? Hud.faint
                          : Hud.green),
                  trailing: Wrap(children: [
                    IconButton(
                      tooltip: 'Screenshot',
                      icon: const Icon(Icons.photo_camera_outlined,
                          size: 18, color: Hud.cyan),
                      onPressed: () => store.runTool('devices.screenshot',
                          {'deviceId': d['id']}, 'Screenshot from ${_name(d)}'),
                    ),
                    IconButton(
                      tooltip: 'Send notification',
                      icon: const Icon(Icons.notifications_active_outlined,
                          size: 18, color: Hud.cyan),
                      onPressed: () => store.runTool('devices.notify', {
                        'deviceId': d['id'],
                        'title': 'Jarvis',
                        'message': 'Hello from Jarvis'
                      }),
                    ),
                  ]),
                ),
            ]),
    );
    final network = AsyncPanel(
      title: 'Network Devices',
      icon: Icons.router_outlined,
      empty: 'No network devices yet. Ask Jarvis to scan the network.',
      actions: [
        HudButton(
          label: 'Scan',
          dense: true,
          icon: Icons.radar,
          onPressed: () => store.send('Scan my network for devices'),
        ),
      ],
      load: () async {
        final result = await store.client.runTool('devices.network.list');
        return result is List
            ? result
            : (result?['devices'] as List<dynamic>? ?? []);
      },
      builder: (context, items, _) {
        final rooms = <String, List<dynamic>>{};
        for (final d in items) {
          rooms
              .putIfAbsent((d['room'] ?? 'Unassigned').toString(), () => [])
              .add(d);
        }
        return ListView(children: [
          for (final entry in rooms.entries) ...[
            Padding(
              padding: const EdgeInsets.only(top: 4, bottom: 6),
              child: Text(entry.key.toUpperCase(),
                  style: Hud.label.copyWith(letterSpacing: 2, color: Hud.cyan)),
            ),
            for (final d in entry.value)
              HudRow(
                title: _name(d),
                subtitle: [d['host'] ?? d['address'], d['kind']]
                    .whereType<Object>()
                    .join(' · '),
                leading: StatusDot(d['online'] == true
                    ? Hud.green
                    : d['online'] == false
                        ? Hud.red
                        : Hud.faint),
              ),
          ],
        ]);
      },
    );
    return twoColumns(agents, network);
  }
}

// ------------------------------------------------------------ automation

class AutomationPage extends StatelessWidget {
  const AutomationPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final routines = HudPanel(
      title: 'Routines',
      icon: Icons.settings_suggest_outlined,
      child: store.routines.isEmpty
          ? const HudEmpty(
              'No routines yet. Ask Jarvis: "create a good morning routine".')
          : ListView(children: [
              for (final r in store.routines)
                HudRow(
                  title: _name(r),
                  subtitle: [
                    if (r['enabled'] == false) 'disabled',
                    r['trigger'] is Map
                        ? (r['trigger']['type'] ?? '').toString()
                        : (r['trigger'] ?? '').toString(),
                    r['description'] ?? '',
                  ].where((s) => s.toString().isNotEmpty).join(' · '),
                  color: r['enabled'] == false ? Hud.faint : Hud.cyan,
                  trailing: HudButton(
                    label: 'Run',
                    dense: true,
                    icon: Icons.play_arrow,
                    onPressed: () async {
                      try {
                        await store.client.runRoutine(r['id']);
                        store.log('Routine started: ${_name(r)}',
                            color: Hud.green);
                      } catch (e) {
                        store.showPopup(HudPopup(
                            title: 'Routine failed',
                            body: e.toString(),
                            color: Hud.red));
                      }
                    },
                  ),
                ),
            ]),
    );
    Widget list(String title, IconData icon, List<dynamic> items) => Expanded(
          child: HudPanel(
            title: title,
            icon: icon,
            child: items.isEmpty
                ? const HudEmpty('None')
                : ListView(children: [
                    for (final item in items)
                      HudRow(
                          title: _name(item),
                          subtitle: (item['endsAt'] ??
                                  item['dueAt'] ??
                                  item['time'] ??
                                  item['due_at'] ??
                                  '')
                              .toString()),
                  ]),
          ),
        );
    final schedule = Column(children: [
      list('Timers', Icons.timer_outlined, store.timers),
      const SizedBox(height: 12),
      list('Alarms', Icons.alarm, store.alarms),
      const SizedBox(height: 12),
      list('Reminders', Icons.event_note, store.reminders),
    ]);
    return twoColumns(routines, schedule, leftFlex: 3, rightFlex: 2);
  }
}

// ------------------------------------------------------------ integrations

class IntegrationsPage extends StatelessWidget {
  const IntegrationsPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final items = store.integrations;
    return HudPanel(
      title: 'Integrations',
      icon: Icons.extension_outlined,
      trailing: Text(
          '${items.where((i) => i['state'] == 'connected').length} / ${items.length} connected',
          style: Hud.label),
      child: items.isEmpty
          ? const HudEmpty('No integrations reported')
          : GridView.extent(
              maxCrossAxisExtent: 320,
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: 2.3,
              children: [
                for (final item in items)
                  HudTile(
                    color: stateColor(item['state']?.toString()),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(children: [
                          StatusDot(stateColor(item['state']?.toString())),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(_name(item),
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    color: Colors.white,
                                    fontWeight: FontWeight.w600)),
                          ),
                        ]),
                        const SizedBox(height: 4),
                        Expanded(
                          child: Text(
                            [
                              item['state'],
                              if (item['mock'] == true) 'mock',
                              if (item['state'] != 'connected')
                                item['lastError']
                            ].whereType<Object>().join(' · '),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: Hud.label,
                          ),
                        ),
                        if (item['state'] != 'disabled')
                          Row(children: [
                            HudButton(
                              label: 'Test',
                              dense: true,
                              onPressed: () async {
                                try {
                                  final r = await store.client
                                      .testIntegration(item['id'].toString());
                                  store.showPopup(HudPopup(
                                    title: '${_name(item)} test',
                                    body: r['ok'] == false
                                        ? (r['error'] ?? 'Failed').toString()
                                        : 'Connection is working.',
                                    color:
                                        r['ok'] == false ? Hud.red : Hud.green,
                                    icon: Icons.network_check,
                                  ));
                                } catch (e) {
                                  store.showPopup(HudPopup(
                                      title: '${_name(item)} test',
                                      body: e.toString(),
                                      color: Hud.red));
                                }
                              },
                            ),
                            const SizedBox(width: 6),
                            HudButton(
                              label: 'Reconnect',
                              dense: true,
                              onPressed: () async {
                                try {
                                  await store.client.reconnectIntegration(
                                      item['id'].toString());
                                } catch (_) {}
                                await store.refresh();
                              },
                            ),
                          ]),
                      ],
                    ),
                  ),
              ],
            ),
    );
  }
}

// ------------------------------------------------------------ developer tools

class DeveloperPage extends StatefulWidget {
  const DeveloperPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<DeveloperPage> createState() => _DeveloperPageState();
}

class _DeveloperPageState extends State<DeveloperPage> {
  late final Future<List<dynamic>> tools = widget.store.client.tools();
  final search = TextEditingController();
  final input = TextEditingController(text: '{}');
  Map<String, dynamic>? selected;
  String output = '';
  bool running = false;

  @override
  void dispose() {
    search.dispose();
    input.dispose();
    super.dispose();
  }

  Future<void> _run() async {
    final tool = selected;
    if (tool == null) return;
    Map<String, dynamic> value;
    try {
      value = (jsonDecode(input.text.trim().isEmpty ? '{}' : input.text) as Map)
          .cast<String, dynamic>();
    } catch (e) {
      setState(() => output = 'Input is not valid JSON: $e');
      return;
    }
    setState(() => running = true);
    final result = await widget.store.runTool(tool['name'].toString(), value);
    if (!mounted) return;
    setState(() {
      running = false;
      output = result == null
          ? '(no result: see the pop-up)'
          : const JsonEncoder.withIndent('  ').convert(result);
    });
  }

  @override
  Widget build(BuildContext context) {
    final list = HudPanel(
      title: 'Tools',
      icon: Icons.code,
      child: Column(children: [
        TextField(
          controller: search,
          onChanged: (_) => setState(() {}),
          style: const TextStyle(color: Hud.text),
          decoration: const InputDecoration(
              hintText: 'Search tools',
              prefixIcon: Icon(Icons.search, color: Hud.dim, size: 18)),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: FutureBuilder<List<dynamic>>(
            future: tools,
            builder: (context, snapshot) {
              if (!snapshot.hasData) {
                return snapshot.hasError
                    ? HudEmpty(snapshot.error.toString())
                    : const Center(
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: Hud.cyan));
              }
              final query = search.text.toLowerCase();
              final items = snapshot.data!
                  .where((t) => '${t['name']} ${t['description']}'
                      .toLowerCase()
                      .contains(query))
                  .toList();
              return ListView.builder(
                itemCount: items.length,
                itemBuilder: (context, i) {
                  final t = items[i] as Map<String, dynamic>;
                  final active = selected?['name'] == t['name'];
                  return InkWell(
                    onTap: () => setState(() {
                      selected = t;
                      output = '';
                      input.text = '{}';
                    }),
                    child: HudRow(
                      title: t['name'].toString(),
                      subtitle: t['description']?.toString(),
                      color: active ? Hud.cyanBright : Hud.faint,
                    ),
                  );
                },
              );
            },
          ),
        ),
      ]),
    );
    final runner = HudPanel(
      title: selected == null ? 'Run a tool' : selected!['name'].toString(),
      icon: Icons.terminal,
      child: selected == null
          ? const HudEmpty('Pick a tool on the left')
          : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(selected!['description']?.toString() ?? '',
                  style: const TextStyle(color: Hud.text)),
              const SizedBox(height: 4),
              Text('Capability: ${selected!['capability'] ?? '-'}',
                  style: Hud.label),
              if (selected!['inputSchema'] != null ||
                  selected!['input'] != null) ...[
                const SizedBox(height: 8),
                Text('Input schema', style: Hud.label),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 120),
                  child: SingleChildScrollView(
                    child: SelectableText(
                      const JsonEncoder.withIndent('  ').convert(
                          selected!['inputSchema'] ?? selected!['input']),
                      style: const TextStyle(
                          color: Hud.dim,
                          fontFamily: 'monospace',
                          fontSize: 11),
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 10),
              TextField(
                controller: input,
                maxLines: 5,
                minLines: 3,
                style: const TextStyle(
                    color: Hud.text, fontFamily: 'monospace', fontSize: 12.5),
                decoration: const InputDecoration(hintText: '{"key": "value"}'),
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: HudButton(
                    label: running ? 'Running...' : 'Execute',
                    icon: Icons.play_arrow,
                    onPressed: running ? null : _run),
              ),
              const SizedBox(height: 10),
              Expanded(
                child: Container(
                  padding: const EdgeInsets.all(10),
                  color: Hud.bgDeep.withValues(alpha: .7),
                  child: SingleChildScrollView(
                    child: SelectableText(output,
                        style: const TextStyle(
                            color: Hud.green,
                            fontFamily: 'monospace',
                            fontSize: 12)),
                  ),
                ),
              ),
            ]),
    );
    return twoColumns(list, runner, leftFlex: 2, rightFlex: 3);
  }
}

// ------------------------------------------------------------ memory

class MemoryPage extends StatelessWidget {
  const MemoryPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final memories = AsyncPanel(
      title: 'Long-term Memory',
      icon: Icons.storage_rounded,
      empty: 'Jarvis has not remembered anything yet. Say "remember that..."',
      load: store.client.memories,
      builder: (context, items, reload) => ListView(children: [
        for (final m in items)
          HudRow(
            title: (m['content'] ?? m['text'] ?? m['value'] ?? '').toString(),
            subtitle: [m['category'], m['created_at'] ?? m['createdAt']]
                .whereType<Object>()
                .join(' · '),
            trailing: IconButton(
              tooltip: 'Forget',
              icon: const Icon(Icons.delete_outline, size: 18, color: Hud.red),
              onPressed: () async {
                try {
                  await store.client.deleteMemory(m['id']);
                  store.log('Forgot a memory', color: Hud.amber);
                } catch (_) {}
                reload();
              },
            ),
          ),
      ]),
    );
    final notes = AsyncPanel(
      title: 'Notes',
      icon: Icons.sticky_note_2_outlined,
      empty: 'No notes. Say "take a note that..."',
      load: store.client.notes,
      builder: (context, items, _) => ListView(children: [
        for (final n in items)
          HudRow(
            title: (n['title'] ?? '').toString().isEmpty
                ? (n['body'] ?? '').toString().split('\n').first
                : n['title'].toString(),
            subtitle: (n['body'] ?? '').toString(),
            color:
                n['pinned'] == true || n['pinned'] == 1 ? Hud.amber : Hud.cyan,
          ),
      ]),
    );
    return twoColumns(memories, notes);
  }
}

// ------------------------------------------------------------ security

class SecurityPage extends StatelessWidget {
  const SecurityPage({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final s = store.security ?? {};
    final emergency = store.emergency;
    final status = HudPanel(
      title: 'Security Status',
      icon: Icons.shield_outlined,
      color: emergency ? Hud.red : Hud.cyan,
      highlight: emergency,
      child: ListView(children: [
        SizedBox(
          height: 110,
          child: HudTile(
            color: emergency ? Hud.green : Hud.red,
            active: true,
            onTap: emergency ? store.resume : store.emergencyStop,
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(
                  emergency
                      ? Icons.play_circle_outline
                      : Icons.pan_tool_outlined,
                  size: 40,
                  color: emergency ? Hud.green : Hud.red,
                  shadows: Hud.glow(emergency ? Hud.green : Hud.red, 12)),
              const SizedBox(width: 16),
              Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(emergency ? 'RESUME SYSTEMS' : 'EMERGENCY STOP',
                        style: TextStyle(
                            color: Colors.white,
                            fontSize: 20,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 2)),
                    Text(
                        emergency
                            ? 'Allow Jarvis to act again'
                            : 'Halt every action immediately',
                        style: Hud.label),
                  ]),
            ]),
          ),
        ),
        const SizedBox(height: 14),
        HudRow(
            title: 'Network access',
            subtitle: (s['networkMode'] ?? '-').toString(),
            leading: const Icon(Icons.lan_outlined, color: Hud.cyan, size: 18)),
        HudRow(
          title: 'Encryption (TLS)',
          subtitle: s['tls'] == true
              ? 'on · ${s['certificateFingerprint'] ?? ''}'
              : 'off (plain http)',
          leading: Icon(Icons.lock_outline,
              color: s['tls'] == true ? Hud.green : Hud.amber, size: 18),
        ),
        HudRow(
            title: 'User accounts',
            subtitle: '${s['accounts'] ?? 0}',
            leading:
                const Icon(Icons.people_outline, color: Hud.cyan, size: 18)),
        HudRow(
            title: 'API token',
            subtitle: s['apiToken'] == true ? 'set' : 'not set',
            leading: const Icon(Icons.key_outlined, color: Hud.cyan, size: 18)),
        HudRow(
            title: 'Vault key store',
            subtitle: (s['keyStore'] ?? '-').toString(),
            leading: const Icon(Icons.enhanced_encryption_outlined,
                color: Hud.cyan, size: 18)),
        const SizedBox(height: 10),
        Text('PERMISSION PROFILE',
            style: Hud.label.copyWith(letterSpacing: 1.5)),
        const SizedBox(height: 6),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final p in const ['strict', 'balanced', 'relaxed', 'guest'])
            HudButton(
              label: p,
              dense: true,
              color: s['permissionProfile'] == p ? Hud.green : Hud.cyan,
              icon: s['permissionProfile'] == p ? Icons.check : null,
              onPressed: () async {
                try {
                  await store.client.applyProfile(p);
                  store.log('Permission profile: $p', color: Hud.green);
                } catch (e) {
                  store.showPopup(HudPopup(
                      title: 'Profile', body: e.toString(), color: Hud.red));
                }
                await store.refresh();
              },
            ),
        ]),
      ]),
    );
    final audit = AsyncPanel(
      title: 'Audit Log',
      icon: Icons.fact_check_outlined,
      empty: 'No audit entries (admins only)',
      load: () => store.client.audit(limit: 100),
      builder: (context, items, _) => ListView(children: [
        for (final e in items)
          HudRow(
            title: e['action'].toString(),
            subtitle: '${e['actor']} · ${e['at']}',
            color: e['action'].toString().contains('fail') ||
                    e['action'].toString().contains('emergency')
                ? Hud.red
                : Hud.cyan,
          ),
      ]),
    );
    return twoColumns(status, audit);
  }
}

// ------------------------------------------------------------ settings

class SettingsPage extends StatefulWidget {
  const SettingsPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  late final url = TextEditingController(text: widget.store.client.baseUrl);
  late final token = TextEditingController(text: widget.store.client.apiToken);

  @override
  void dispose() {
    url.dispose();
    token.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    final ai = store.health?['ai'] as Map<String, dynamic>?;
    final connection = HudPanel(
      title: 'Core Connection',
      icon: Icons.settings_ethernet,
      child: ListView(children: [
        Text('Core address', style: Hud.label),
        const SizedBox(height: 4),
        TextField(controller: url, style: const TextStyle(color: Hud.text)),
        const SizedBox(height: 12),
        Text('API token or access token', style: Hud.label),
        const SizedBox(height: 4),
        TextField(
            controller: token,
            obscureText: true,
            style: const TextStyle(color: Hud.text)),
        const SizedBox(height: 12),
        Align(
          alignment: Alignment.centerLeft,
          child: HudButton(
            label: 'Connect',
            icon: Icons.link,
            onPressed: () async {
              store.client.baseUrl =
                  url.text.trim().replaceAll(RegExp(r'/+$'), '');
              store.client.apiToken = token.text.trim();
              await store.refresh();
              store.showPopup(HudPopup(
                title: store.online ? 'Link established' : 'Link failed',
                body: store.online
                    ? 'Connected to ${store.client.baseUrl}'
                    : (store.error ?? 'Core not reachable'),
                color: store.online ? Hud.green : Hud.red,
                icon: Icons.settings_ethernet,
              ));
            },
          ),
        ),
        const SizedBox(height: 20),
        HudRow(
            title: 'Core',
            subtitle: store.online ? 'online' : 'offline',
            leading: StatusDot(store.online ? Hud.green : Hud.red)),
        HudRow(
            title: 'Live updates',
            subtitle: store.eventsLive ? 'connected' : 'reconnecting',
            leading: StatusDot(store.eventsLive ? Hud.green : Hud.amber)),
        HudRow(
            title: 'AI provider',
            subtitle: '${ai?['provider'] ?? '-'} · ${ai?['model'] ?? ''}',
            leading: StatusDot(ai?['ok'] == true ? Hud.green : Hud.red)),
        HudRow(
            title: 'Version',
            subtitle: store.update == null
                ? 'not checked yet'
                : store.update!['available'] == true
                    ? '${store.update!['current']} · ${store.update!['latest']} is out'
                    : '${store.update!['current']} · up to date',
            leading: StatusDot(
                store.update?['available'] == true ? Hud.amber : Hud.green)),
        const SizedBox(height: 6),
        Align(
          alignment: Alignment.centerLeft,
          child: Wrap(spacing: 8, children: [
            HudButton(
                label: 'Updates',
                icon: Icons.system_update_alt,
                dense: true,
                onPressed: () async {
                  if (store.update == null) await store.checkUpdates();
                  if (context.mounted) await showUpdateDialog(context, store);
                }),
            HudButton(
                label: 'Sounds',
                icon: Icons.music_note_outlined,
                dense: true,
                onPressed: () => showSoundSettings(context, store)),
            HudButton(
                label: 'Name & region',
                icon: Icons.person_pin_circle_outlined,
                dense: true,
                onPressed: () =>
                    showFirstRunSetup(context, store, force: true)),
          ]),
        ),
      ]),
    );
    final about = HudPanel(
      title: 'About',
      icon: Icons.info_outline,
      child: ListView(children: const [
        SizedBox(height: 180, child: ArcReactor(state: JarvisState.idle)),
        SizedBox(height: 8),
        Text('NekoSune Jarvis HUD',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.white, fontSize: 16)),
        SizedBox(height: 14),
        Text('Shortcuts', style: TextStyle(color: Hud.cyan)),
        SizedBox(height: 4),
        Text(
            'Ctrl+Space  open the command console\nEsc  close it\nClick the core  talk to Jarvis',
            style: TextStyle(
                color: Hud.text,
                fontFamily: 'monospace',
                fontSize: 12,
                height: 1.6)),
        SizedBox(height: 14),
        Text(
            'Start with another Core address:\nflutter run --dart-define=JARVIS_BASE_URL=http://192.168.1.100:3000',
            style: TextStyle(color: Hud.dim, fontSize: 12)),
      ]),
    );
    return twoColumns(connection, about);
  }
}
