import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

const spicetifyInstallUrl = 'https://spicetify.app/docs/getting-started';

/// Spotify through the "Jarvis for Spotify" Spicetify extension: connection,
/// song requests, and installing the extension.
class SpotifyPanel extends StatefulWidget {
  const SpotifyPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  State<SpotifyPanel> createState() => _SpotifyPanelState();
}

class _SpotifyPanelState extends State<SpotifyPanel> {
  JarvisStore get store => widget.store;
  Map<String, dynamic>? status;
  String? code;
  bool installing = false;
  String kind = 'track';
  final request = TextEditingController();
  Timer? poll;

  @override
  void initState() {
    super.initState();
    _load();
    poll = Timer.periodic(const Duration(seconds: 5), (_) => _load());
  }

  @override
  void dispose() {
    poll?.cancel();
    request.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      status = await store.client.getJson('/api/v1/spicetify');
    } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _showCode({bool fresh = false}) async {
    try {
      final r = fresh
          ? await store.client.postJson('/api/v1/spicetify/pairing')
          : await store.client.getJson('/api/v1/spicetify/pairing');
      code = '${r['code']}';
    } catch (e) {
      store.showPopup(
          HudPopup(title: 'Pairing code', body: '$e', color: Hud.red));
    }
    if (mounted) setState(() {});
  }

  Future<void> _install() async {
    final go = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: Hud.panel,
        title: const Text('Install Jarvis for Spotify?',
            style: TextStyle(color: Hud.text)),
        content: const Text(
            'Jarvis copies its extension into Spicetify, turns it on and runs "spicetify apply". '
            'Spotify restarts with it. Your other Spicetify extensions and themes stay as they are.',
            style: TextStyle(color: Hud.dim)),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Install')),
        ],
      ),
    );
    if (go != true) return;
    setState(() => installing = true);
    try {
      final r = await store.client.postJson('/api/v1/spicetify/install');
      store.showPopup(HudPopup(
          title: 'Jarvis for Spotify installed',
          body:
              'Spotify is restarting with the extension. ${r['applied'] ?? ''}',
          icon: Icons.check_circle_outline,
          color: Hud.green,
          duration: const Duration(seconds: 10)));
    } catch (e) {
      store.showPopup(HudPopup(
          title: 'Spotify extension',
          body: '$e',
          icon: Icons.error_outline,
          color: Hud.red));
    } finally {
      if (mounted) setState(() => installing = false);
    }
  }

  Future<void> _play({bool queue = false}) async {
    final text = request.text.trim();
    if (text.isEmpty) return;
    final r = await store.runTool(
        'spotify.request',
        {'query': text, 'kind': kind, 'queue': queue},
        queue ? 'Queued on Spotify' : 'Playing on Spotify');
    if (r is Map) {
      store.showPopup(HudPopup(
          title: queue ? 'Queued' : 'Now playing',
          body: '${r['playing'] ?? r['queued'] ?? ''}',
          icon: Icons.music_note,
          color: Hud.green));
      request.clear();
    }
    _load();
  }

  Future<void> _control(String action) async {
    await store.runTool(
        'spotify.app.control', {'action': action}, 'Spotify: $action');
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final connected = status?['connected'] == true;
    final now = status?['state'] as Map?;
    final track = now?['track'];
    final artists = ((now?['artists'] as List?) ?? []).join(', ');
    return HudPanel(
      title: 'Spicetify integration',
      icon: Icons.library_music_outlined,
      highlight: connected,
      trailing: Text(
          connected
              ? 'CONNECTED${status?['version'] != null ? ' · v${status!['version']}' : ''}'
              : 'NOT CONNECTED',
          style: TextStyle(
              color: connected ? Hud.green : Hud.amber,
              fontSize: 11,
              letterSpacing: 1.4)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: double.infinity,
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: Hud.amber.withValues(alpha: .08),
            border: Border.all(color: Hud.amber.withValues(alpha: .6)),
          ),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Row(children: [
              Icon(Icons.warning_amber_rounded, color: Hud.amber, size: 18),
              SizedBox(width: 6),
              Text('USE AT YOUR OWN RISK',
                  style: TextStyle(
                      color: Hud.amber,
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 1.2)),
            ]),
            const SizedBox(height: 4),
            const Text(
                'This is not the official Spotify connection. Spicetify is an unofficial add-on that modifies the Spotify app, and the Jarvis extension runs inside it. '
                'Modifying the app is against Spotify\'s terms, so your Spotify account could be suspended or banned. '
                'The official, safer connection is "Spotify (official API)" under Integrations.',
                style: TextStyle(color: Hud.text, fontSize: 12)),
            const SizedBox(height: 6),
            Wrap(
                spacing: 8,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  HudButton(
                      label: 'Get the Spicetify installer',
                      icon: Icons.open_in_new,
                      dense: true,
                      color: Hud.amber,
                      onPressed: () => store.browser
                          .show(target: spicetifyInstallUrl, navigate: true)),
                  SelectableText(spicetifyInstallUrl,
                      style: const TextStyle(color: Hud.dim, fontSize: 11)),
                ]),
          ]),
        ),
        if (connected) ...[
          Text(
              track == null
                  ? 'Nothing playing'
                  : '$track${artists.isNotEmpty ? ' · $artists' : ''}',
              style: const TextStyle(color: Hud.text, fontSize: 14)),
          const SizedBox(height: 6),
          Wrap(spacing: 6, children: [
            for (final (action, icon) in [
              ('previous', Icons.skip_previous),
              (
                'toggle',
                now?['playing'] == true ? Icons.pause : Icons.play_arrow
              ),
              ('next', Icons.skip_next),
              ('shuffle', Icons.shuffle),
              (
                'like',
                now?['liked'] == true ? Icons.favorite : Icons.favorite_border
              ),
            ])
              IconButton(
                  onPressed: () => _control(action),
                  icon: Icon(icon, color: Hud.cyan, size: 20)),
          ]),
          Row(children: [
            Expanded(
              child: TextField(
                controller: request,
                style: const TextStyle(color: Hud.text),
                decoration: const InputDecoration(
                    isDense: true,
                    hintText: 'Request a song, album, artist or playlist'),
                onSubmitted: (_) => _play(),
              ),
            ),
            const SizedBox(width: 6),
            DropdownButton<String>(
              value: kind,
              dropdownColor: Hud.panel,
              style: const TextStyle(color: Hud.text, fontSize: 12),
              items: const [
                DropdownMenuItem(value: 'track', child: Text('Song')),
                DropdownMenuItem(value: 'album', child: Text('Album')),
                DropdownMenuItem(value: 'artist', child: Text('Artist')),
                DropdownMenuItem(value: 'playlist', child: Text('Playlist')),
                DropdownMenuItem(
                    value: 'my-playlist', child: Text('My playlist')),
              ],
              onChanged: (v) => setState(() => kind = v ?? kind),
            ),
            const SizedBox(width: 6),
            HudButton(
                label: 'Play',
                icon: Icons.play_arrow,
                dense: true,
                onPressed: () => _play()),
            const SizedBox(width: 6),
            HudButton(
                label: 'Queue',
                icon: Icons.queue_music,
                dense: true,
                onPressed: kind == 'track' ? () => _play(queue: true) : null),
          ]),
          const SizedBox(height: 4),
          const Text(
              'Or just say "Hey Jarvis, play Livin\' on a Prayer by Bon Jovi".',
              style: TextStyle(color: Hud.dim, fontSize: 11)),
        ] else
          Text(
              status?['spicetifyInstalled'] == true
                  ? 'Open Spotify. If it does not connect, install the Jarvis extension: it lets Jarvis play what you ask for, using Spotify\'s own sign-in (no Spotify developer app needed).'
                  : 'Needs Spicetify (spicetify.app), which adds extensions to the Spotify app. Install it, then install the Jarvis extension here.',
              style: Hud.label),
        const SizedBox(height: 8),
        Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              HudButton(
                  label: installing
                      ? 'Installing...'
                      : (connected
                          ? 'Reinstall extension'
                          : 'Install extension'),
                  icon: Icons.extension_outlined,
                  dense: true,
                  onPressed: installing || status?['spicetifyInstalled'] != true
                      ? null
                      : _install),
              HudButton(
                  label:
                      code == null ? 'Show pairing code' : 'New pairing code',
                  icon: Icons.key_outlined,
                  dense: true,
                  onPressed: () => _showCode(fresh: code != null)),
              if (code != null) ...[
                SelectableText(code!, style: Hud.title.copyWith(fontSize: 13)),
                IconButton(
                    tooltip: 'Copy',
                    onPressed: () =>
                        Clipboard.setData(ClipboardData(text: code!)),
                    icon: const Icon(Icons.copy, size: 16, color: Hud.cyan)),
              ],
            ]),
        if (code != null)
          const Text(
              'Only needed for a copy of the extension from GitHub: Spotify asks for this code once. Installing from here fills it in.',
              style: TextStyle(color: Hud.dim, fontSize: 11)),
      ]),
    );
  }
}
