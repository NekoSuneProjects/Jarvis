import 'package:flutter/material.dart';
import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// PlayStation and Xbox on the Games page: the PSN sign-in, consoles found on
/// the network, waking a console, the OBS capture source for reading a
/// console's screen, and how far into each game Jarvis thinks you are.
class ConsolesPanel extends StatefulWidget {
  const ConsolesPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  State<ConsolesPanel> createState() => _ConsolesPanelState();
}

class _ConsolesPanelState extends State<ConsolesPanel> {
  JarvisStore get store => widget.store;
  Map<String, dynamic>? status;
  Map<String, dynamic>? lan;
  bool scanning = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      status = await store.client.getJson('/api/v1/consoles/status');
    } catch (_) {}
    if (mounted) setState(() {});
  }

  void _say(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _scan() async {
    setState(() => scanning = true);
    try {
      final r = await store.client.runTool('consoles.status', {});
      if (r is Map) lan = r.cast<String, dynamic>();
    } catch (e) {
      _say('$e');
    }
    scanning = false;
    await _load();
  }

  Future<String?> _ask(String title, String help,
      {String? initial, bool secret = false}) {
    final field = TextEditingController(text: initial ?? '');
    return showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: Hud.panel,
        title: Text(title, style: const TextStyle(color: Hud.text)),
        content: SizedBox(
          width: 460,
          child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(help,
                    style: const TextStyle(color: Hud.dim, fontSize: 12)),
                const SizedBox(height: 10),
                TextField(
                    controller: field,
                    obscureText: secret,
                    autofocus: true,
                    style: const TextStyle(color: Hud.text)),
              ]),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.pop(context, field.text.trim()),
              child: const Text('Save')),
        ],
      ),
    );
  }

  Future<void> _connectPsn() async {
    final code = await _ask(
        'Connect PlayStation',
        'Sign in at playstation.com in your browser, then open\n'
            'https://ca.account.sony.com/api/v1/ssocookie\n'
            'and paste the "npsso" code here. Unofficial: it is the same sign-in Home Assistant uses. '
            'Jarvis only reads what you are playing and your trophies.',
        secret: true);
    if (code == null || code.isEmpty) return;
    try {
      await store.client.postJson('/api/v1/consoles/psn', {'npsso': code});
      _say('PlayStation connected');
    } catch (e) {
      _say('$e');
    }
    await _load();
  }

  Future<void> _save(Map<String, dynamic> body) async {
    try {
      await store.client.postJson('/api/v1/consoles/settings', body);
    } catch (e) {
      _say('$e');
    }
    await _load();
  }

  Future<void> _wake(String console) async {
    try {
      await store.client.runTool('consoles.wake', {'console': console});
      _say('Sent the wake signal');
    } catch (e) {
      _say('$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final psn = (status?['psn'] as Map?) ?? {};
    final connected = psn['connected'] == true;
    final presence = psn['presence'] as Map?;
    final playing = presence?['playing'] as Map?;
    final playstations = (lan?['playstations'] as List?) ?? [];
    final xboxes = (lan?['xboxes'] as List?) ?? [];
    final progress = (status?['progress'] as List?) ?? [];
    const small = TextStyle(color: Hud.dim, fontSize: 12);

    return HudPanel(
      title: 'Consoles',
      icon: Icons.videogame_asset_outlined,
      trailing: IconButton(
          onPressed: _load,
          icon: const Icon(Icons.refresh, color: Hud.cyan, size: 18)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          StatusDot(connected ? Hud.green : Hud.faint),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              !connected
                  ? 'PlayStation Network not connected'
                  : presence?['error'] != null
                      ? 'PlayStation: ${presence!['error']}'
                      : playing != null
                          ? 'Playing ${playing['name']} on ${playing['platform'] ?? 'PlayStation'}'
                          : presence?['online'] == true
                              ? 'Online on ${presence?['platform'] ?? 'PlayStation'}'
                              : 'PlayStation offline',
              style: const TextStyle(color: Hud.text),
            ),
          ),
          connected
              ? HudButton(
                  label: 'Disconnect',
                  dense: true,
                  color: Hud.dim,
                  onPressed: () async {
                    await store.client.deleteJson('/api/v1/consoles/psn');
                    await _load();
                  })
              : HudButton(
                  label: 'Connect PlayStation',
                  icon: Icons.link,
                  dense: true,
                  onPressed: _connectPsn),
        ]),
        const SizedBox(height: 10),
        Wrap(spacing: 8, runSpacing: 6, children: [
          HudButton(
              label: scanning ? 'Looking...' : 'Find consoles',
              icon: Icons.wifi_find,
              dense: true,
              onPressed: scanning ? null : _scan),
          HudButton(
              label: 'Wake PS5',
              icon: Icons.power_settings_new,
              dense: true,
              onPressed: () => _wake('ps5')),
          HudButton(
              label: 'Turn on Xbox',
              icon: Icons.power_settings_new,
              dense: true,
              onPressed: () => _wake('xbox')),
          HudButton(
              label: status?['ps5Credential'] == true
                  ? 'PS5 credential set'
                  : 'Set PS5 credential',
              icon: Icons.key,
              dense: true,
              color: Hud.dim,
              onPressed: () async {
                final v = await _ask('PS5 Remote Play credential',
                    'Waking the PS5 needs the user-credential number from a Remote Play registration (pyremoteplay and ps5-wake show it). Leave empty to keep the current one.',
                    secret: true);
                if (v != null && v.isNotEmpty) {
                  await _save({'ps5Credential': v});
                }
              }),
          HudButton(
              label: 'Capture source: ${status?['captureSource'] ?? 'auto'}',
              icon: Icons.videocam_outlined,
              dense: true,
              color: Hud.dim,
              onPressed: () async {
                final v = await _ask('OBS capture source',
                    'The OBS source that shows your console (capture card). Jarvis reads the console screen from it. Leave empty to find it by itself.',
                    initial: status?['captureSource']?.toString());
                if (v != null) await _save({'captureSource': v});
              }),
        ]),
        if (lan != null) ...[
          const SizedBox(height: 10),
          if (playstations.isEmpty && xboxes.isEmpty)
            const Text(
                'No consoles answered. They must be on (or in rest/sleep mode) and on this network.',
                style: small),
          for (final p in playstations)
            Text(
                '${p['type']} ${p['name'] ?? ''} at ${p['host']}: ${p['state'] == 'on' ? 'on' : p['state'] == 'rest' ? 'rest mode' : 'unknown'}${p['runningApp'] != null ? ', running ${p['runningApp']}' : ''}',
                style: const TextStyle(color: Hud.text)),
          for (final x in xboxes)
            Text('Xbox ${x['name']} at ${x['host']}',
                style: const TextStyle(color: Hud.text)),
        ],
        const SizedBox(height: 8),
        const Text(
            'Sony lets no app start or close PS5 games, and Xbox games need a Microsoft sign-in that is not set up yet. Jarvis can wake them and see what is playing.',
            style: small),
        if (progress.isNotEmpty) ...[
          const SizedBox(height: 12),
          const Text('Where you are in each game',
              style: TextStyle(color: Hud.cyan)),
          const SizedBox(height: 4),
          for (final g in progress)
            Text('${g['game']}: ${g['note']}',
                style: const TextStyle(color: Hud.text, fontSize: 13)),
        ],
      ]),
    );
  }
}
