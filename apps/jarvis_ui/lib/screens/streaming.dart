import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// Opens the Twitch or Kick sign-in in the browser on the PC running Jarvis.
Future<void> _connect(JarvisStore store, String platform) async {
  final name = platform == 'kick' ? 'Kick' : 'Twitch';
  try {
    await store.client.connectAccount(platform);
    store.showPopup(HudPopup(
      title: 'Sign-in opened',
      body:
          'Finish signing in to $name in the browser on the computer running Jarvis. This page updates when it is done.',
      icon: Icons.login,
    ));
  } catch (e) {
    store.showPopup(
        HudPopup(title: name, body: '$e', icon: Icons.error_outline));
  }
}

/// How long a stream has been live, from its start time: "2h 14m".
String uptime(String? startedAt) {
  final start = DateTime.tryParse(startedAt ?? '');
  if (start == null) return '';
  final d = DateTime.now().toUtc().difference(start.toUtc());
  return d.inHours > 0
      ? '${d.inHours}h ${d.inMinutes % 60}m'
      : '${d.inMinutes}m';
}

Color _platformColor(String? p) =>
    p == 'kick' ? const Color(0xFF53FC18) : const Color(0xFF9146FF);

Color? _hex(String? value) {
  final v = (value ?? '').replaceFirst('#', '');
  final n = int.tryParse(v, radix: 16);
  return v.length == 6 && n != null ? Color(0xFF000000 | n) : null;
}

/// One platform's line: live dot, name, viewers and uptime, then the title and game.
class _PlatformLine extends StatelessWidget {
  const _PlatformLine(this.store, this.p, {this.compact = false});

  final JarvisStore store;
  final Map<String, dynamic> p;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final name = p['platform'] == 'kick' ? 'Kick' : 'Twitch';
    final id = p['platform']?.toString() ?? 'twitch';
    if (p['connected'] != true) {
      return Row(children: [
        Expanded(
            child: Text('$name: not connected',
                style: Hud.label.copyWith(fontSize: 11))),
        HudButton(
            label: 'Connect $name',
            icon: Icons.login,
            dense: true,
            onPressed: () => _connect(store, id)),
      ]);
    }
    if (p['error'] != null) {
      return Text('$name: ${p['error']}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(color: Hud.red, fontSize: 11));
    }
    final live = p['live'] == true;
    final missing = (p['missingScopes'] as List<dynamic>? ?? []);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        StatusDot(live ? Hud.red : Hud.faint, size: 8),
        const SizedBox(width: 6),
        Text(name,
            style: TextStyle(
                color: _platformColor(p['platform']?.toString()),
                fontWeight: FontWeight.w700,
                fontSize: 13)),
        const SizedBox(width: 8),
        Text(
            live
                ? 'LIVE · ${p['viewers'] ?? 0} watching · ${uptime(p['startedAt']?.toString())}'
                : 'offline',
            style: TextStyle(color: live ? Hud.text : Hud.dim, fontSize: 12)),
      ]),
      Padding(
        padding: const EdgeInsets.only(left: 14, top: 2),
        child: Text(
            '${p['title'] ?? ''}${p['game'] != null ? '  ·  ${p['game']}' : ''}',
            maxLines: compact ? 1 : 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: Hud.dim, fontSize: 11)),
      ),
      if (missing.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 14, top: 2),
          child: Row(children: [
            Expanded(
              child: Text(
                  'Connect $name again to turn on chat, follower alerts and clips.',
                  style: const TextStyle(color: Hud.amber, fontSize: 10)),
            ),
            HudButton(
                label: 'Reconnect',
                icon: Icons.refresh,
                dense: true,
                color: Hud.amber,
                onPressed: () => _connect(store, id)),
          ]),
        ),
    ]);
  }
}

/// OBS controls: scene buttons, stream, record, mute mic, clip.
class _ObsControls extends StatelessWidget {
  const _ObsControls(this.store, {this.compact = false});

  final JarvisStore store;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final obs = store.streaming?['obs'] as Map<String, dynamic>?;
    if (obs == null) {
      return Text('OBS is off (no WebSocket address set).',
          style: Hud.label.copyWith(fontSize: 11));
    }
    if (obs['error'] != null) {
      return Text('OBS: ${obs['error']}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: Hud.label.copyWith(fontSize: 11));
    }
    final scenes = (obs['scenes'] as List<dynamic>? ?? []).cast<String>();
    final streaming = obs['streaming'] == true;
    final recording = obs['recording'] == true;
    Future<void> act(String tool, Map<String, dynamic> input) async {
      await store.runTool(tool, input);
      await store.refreshStreaming();
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        const Icon(Icons.videocam_outlined, size: 15, color: Hud.dim),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
              'OBS · ${obs['scene'] ?? '-'}'
              '${streaming ? ' · streaming ${obs['streamTime'] ?? ''}'.replaceAll(RegExp(r'\.\d+$'), '') : ''}'
              '${recording ? ' · recording' : ''}'
              ' · ${obs['fps']} fps${(obs['droppedFrames'] ?? 0) > 0 ? ' · ${obs['droppedFrames']} dropped' : ''}',
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: Hud.text, fontSize: 12)),
        ),
      ]),
      const SizedBox(height: 6),
      Wrap(spacing: 6, runSpacing: 6, children: [
        HudButton(
            dense: true,
            label: streaming ? 'End stream' : 'Go live',
            color: streaming ? Hud.red : Hud.green,
            onPressed: () =>
                act('obs.stream', {'action': streaming ? 'stop' : 'start'})),
        HudButton(
            dense: true,
            label: recording ? 'Stop rec' : 'Record',
            color: recording ? Hud.red : Hud.cyan,
            onPressed: () =>
                act('obs.record', {'action': recording ? 'stop' : 'start'})),
        HudButton(
            dense: true,
            label: 'Mute mic',
            onPressed: () => act('obs.mute', {'source': 'mic'})),
        HudButton(
            dense: true,
            label: 'Clip',
            color: Hud.amber,
            onPressed: () => act('stream.clip', {})),
        if (!compact)
          for (final s in scenes)
            HudButton(
                dense: true,
                label: s,
                color: s == obs['scene'] ? Hud.green : Hud.blue,
                onPressed: () => act('obs.scene', {'scene': s})),
      ]),
      if (compact && scenes.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: SizedBox(
            height: 28,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final s in scenes)
                Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: ChoiceChip(
                    visualDensity: VisualDensity.compact,
                    label: Text(s, style: const TextStyle(fontSize: 11)),
                    selected: s == obs['scene'],
                    onSelected: (_) => act('obs.scene', {'scene': s}),
                  ),
                ),
            ]),
          ),
        ),
    ]);
  }
}

Widget _chatLine(Map<String, dynamic> m) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 1),
      child: Text.rich(
        TextSpan(children: [
          WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Padding(
                padding: const EdgeInsets.only(right: 4),
                child: StatusDot(_platformColor(m['platform']?.toString()),
                    size: 6),
              )),
          TextSpan(
              text: '${m['user']}: ',
              style: TextStyle(
                  color: _hex(m['color']?.toString()) ?? Hud.cyanBright,
                  fontWeight: FontWeight.w600)),
          TextSpan(
              text: '${m['text']}',
              style: TextStyle(
                  color: m['highlight'] == true ? Hud.amber : Hud.text)),
        ]),
        style: const TextStyle(fontSize: 12),
        maxLines: 3,
        overflow: TextOverflow.ellipsis,
      ),
    );

IconData _alertIcon(String? kind) => switch (kind) {
      'follow' => Icons.favorite_border,
      'raid' => Icons.groups_outlined,
      'bits' => Icons.diamond_outlined,
      _ => Icons.star_border,
    };

/// The compact panel on the home screen.
class StreamPanel extends StatelessWidget {
  const StreamPanel({super.key, required this.store, required this.onOpen});

  final JarvisStore store;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final s = store.streaming;
    final platforms =
        (s?['platforms'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
    final messages = ((s?['chat']?['messages']) as List<dynamic>? ?? [])
        .cast<Map<String, dynamic>>();
    final alerts =
        (s?['alerts'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
    final anyLive = platforms.any((p) => p['live'] == true);
    return HudPanel(
      title: 'Stream',
      icon: Icons.live_tv_outlined,
      highlight: anyLive,
      trailing: InkWell(
          onTap: onOpen,
          child: const Icon(Icons.open_in_full, size: 16, color: Hud.dim)),
      child: s == null
          ? const HudEmpty('Loading stream status...')
          : ListView(padding: EdgeInsets.zero, children: [
              for (final p in platforms)
                Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: _PlatformLine(store, p, compact: true)),
              _ObsControls(store, compact: true),
              if (alerts.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(children: [
                    Icon(_alertIcon(alerts.first['kind']?.toString()),
                        size: 15, color: Hud.amber),
                    const SizedBox(width: 6),
                    Expanded(
                        child: Text('${alerts.first['spoken']}',
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                color: Hud.amber, fontSize: 12))),
                  ]),
                ),
              if (messages.isNotEmpty) ...[
                const SizedBox(height: 6),
                for (final m in messages.reversed.take(3).toList().reversed)
                  _chatLine(m),
              ],
            ]),
    );
  }
}

/// The Streaming page: channels, OBS, live chat, alerts and settings.
class StreamingPage extends StatefulWidget {
  const StreamingPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<StreamingPage> createState() => _StreamingPageState();
}

class _StreamingPageState extends State<StreamingPage> {
  JarvisStore get store => widget.store;
  final send = TextEditingController();

  @override
  void initState() {
    super.initState();
    store.refreshStreaming();
  }

  @override
  void dispose() {
    send.dispose();
    super.dispose();
  }

  Future<void> _sendChat() async {
    final text = send.text.trim();
    if (text.isEmpty) return;
    send.clear();
    await store.runTool('stream.chat.send',
        {'platform': 'both', 'message': text}, 'Sent to chat');
  }

  Future<void> _obsSettings() async {
    final current = store.streaming?['settings'] as Map<String, dynamic>? ?? {};
    final url = TextEditingController(
        text: '${current['obsUrl'] ?? 'ws://127.0.0.1:4455'}');
    final password = TextEditingController();
    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: Hud.panel,
        title: const Text('OBS connection', style: TextStyle(color: Hud.text)),
        content: SizedBox(
          width: 420,
          child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                    'In OBS: Tools > WebSocket Server Settings > Enable WebSocket server. "Show Connect Info" shows the port and password.',
                    style: Hud.label.copyWith(fontSize: 11)),
                const SizedBox(height: 10),
                TextField(
                    controller: url,
                    style: const TextStyle(color: Hud.text),
                    decoration: const InputDecoration(
                        labelText: 'Address (leave empty to turn OBS off)')),
                TextField(
                    controller: password,
                    obscureText: true,
                    style: const TextStyle(color: Hud.text),
                    decoration: InputDecoration(
                        labelText: current['obsPassword'] == true
                            ? 'Password (saved; type to change)'
                            : 'Password')),
              ]),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Save')),
        ],
      ),
    );
    if (saved == true) {
      await store.saveStreamingSettings({
        'obsUrl': url.text.trim(),
        if (password.text.isNotEmpty) 'obsPassword': password.text,
      });
    }
    url.dispose();
    password.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final s = store.streaming;
        final platforms = (s?['platforms'] as List<dynamic>? ?? [])
            .cast<Map<String, dynamic>>();
        final messages = ((s?['chat']?['messages']) as List<dynamic>? ?? [])
            .cast<Map<String, dynamic>>();
        final chatStatus =
            (s?['chat']?['status'] as Map<String, dynamic>?) ?? {};
        final alerts =
            (s?['alerts'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
        final settings = (s?['settings'] as Map<String, dynamic>?) ?? {};

        final channels = HudPanel(
          title: 'Channels',
          icon: Icons.live_tv_outlined,
          child: ListView(padding: EdgeInsets.zero, children: [
            for (final p in platforms)
              Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _PlatformLine(store, p)),
            const Divider(color: Hud.faint),
            Row(children: [
              Expanded(child: _ObsControls(store)),
              IconButton(
                  tooltip: 'OBS connection',
                  onPressed: _obsSettings,
                  icon: const Icon(Icons.settings, size: 18, color: Hud.dim)),
            ]),
            const Divider(color: Hud.faint),
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              value: settings['alertsSpeak'] != false,
              title: const Text('Say alerts out loud',
                  style: TextStyle(color: Hud.text, fontSize: 13)),
              subtitle: Text('Follows, subs, gifts, raids and bits',
                  style: Hud.label.copyWith(fontSize: 11)),
              onChanged: (v) => store.saveStreamingSettings({'alertsSpeak': v}),
            ),
            Row(children: [
              const Text('Read chat out loud: ',
                  style: TextStyle(color: Hud.text, fontSize: 13)),
              for (final (id, label) in const [
                ('off', 'Off'),
                ('highlights', 'Questions & mentions'),
                ('all', 'Everything')
              ])
                Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: ChoiceChip(
                    visualDensity: VisualDensity.compact,
                    label: Text(label, style: const TextStyle(fontSize: 11)),
                    selected: (settings['chatSpeak'] ?? 'off') == id,
                    onSelected: (_) =>
                        store.saveStreamingSettings({'chatSpeak': id}),
                  ),
                ),
            ]),
          ]),
        );

        final chat = HudPanel(
          title: 'Live chat',
          icon: Icons.forum_outlined,
          trailing: Text(
              [
                if (chatStatus['twitch'] != null)
                  'Twitch: ${chatStatus['twitch']}',
                if (chatStatus['kick'] != null) 'Kick: ${chatStatus['kick']}',
              ].join('  ·  '),
              overflow: TextOverflow.ellipsis,
              style: Hud.label.copyWith(fontSize: 10)),
          child: Column(children: [
            Expanded(
              child: messages.isEmpty
                  ? const HudEmpty(
                      'No chat yet. Messages from Twitch and Kick show here; questions and mentions are in amber.')
                  : ListView(
                      reverse: true,
                      padding: EdgeInsets.zero,
                      children: [
                          for (final m in messages.reversed) _chatLine(m),
                        ]),
            ),
            Row(children: [
              Expanded(
                child: TextField(
                  controller: send,
                  style: const TextStyle(color: Hud.text, fontSize: 13),
                  decoration: const InputDecoration(
                      isDense: true,
                      hintText: 'Send to your chat (Twitch and Kick)'),
                  onSubmitted: (_) => _sendChat(),
                ),
              ),
              IconButton(
                  onPressed: _sendChat,
                  icon: const Icon(Icons.send, size: 18, color: Hud.cyan)),
            ]),
          ]),
        );

        final alertPanel = HudPanel(
          title: 'Alerts',
          icon: Icons.notifications_active_outlined,
          child: alerts.isEmpty
              ? const HudEmpty(
                  'Follows, subs, gifts, raids and bits show here.')
              : ListView(padding: EdgeInsets.zero, children: [
                  for (final a in alerts)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(_alertIcon(a['kind']?.toString()),
                          color: _platformColor(a['platform']?.toString()),
                          size: 20),
                      title: Text('${a['spoken']}',
                          style:
                              const TextStyle(color: Hud.text, fontSize: 12)),
                      subtitle: a['message'] != null
                          ? Text('${a['message']}',
                              style: Hud.label.copyWith(fontSize: 11))
                          : null,
                      trailing: Text(
                          TimeOfDay.fromDateTime(
                                  DateTime.tryParse('${a['at']}')?.toLocal() ??
                                      DateTime.now())
                              .format(context),
                          style: Hud.label.copyWith(fontSize: 10)),
                    ),
                ]),
        );

        return LayoutBuilder(builder: (context, c) {
          if (c.maxWidth < 1000) {
            return ListView(children: [
              SizedBox(height: 460, child: channels),
              const SizedBox(height: 12),
              SizedBox(height: 420, child: chat),
              const SizedBox(height: 12),
              SizedBox(height: 300, child: alertPanel),
            ]);
          }
          return Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Expanded(flex: 34, child: channels),
            const SizedBox(width: 12),
            Expanded(flex: 40, child: chat),
            const SizedBox(width: 12),
            Expanded(flex: 26, child: alertPanel),
          ]);
        });
      },
    );
  }
}
