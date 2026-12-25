import 'dart:async';
import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';
import 'consoles.dart';

String _gb(num? bytes) =>
    bytes == null ? '-' : '${(bytes / 1e9).toStringAsFixed(2)} GB';

/// Drives, what fills them, safe junk cleanup, hardware sensors and crash history.
class PcCarePage extends StatefulWidget {
  const PcCarePage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<PcCarePage> createState() => _PcCarePageState();
}

class _PcCarePageState extends State<PcCarePage> {
  JarvisStore get store => widget.store;
  List<dynamic> drives = [];
  Map<String, dynamic>? recycle;
  Map<String, dynamic>? scan;
  Map<String, dynamic>? plan;
  Map<String, dynamic>? cleaned;
  Map<String, dynamic>? sensors;
  Map<String, dynamic>? crashes;
  final busy = <String>{};
  final chosen = <String>{};
  final extras = <String>{};
  String scanPath = 'C:\\';
  String? planRoot;

  /// Opt-in cleanups: safe, but they cost something (slower game loads, songs downloading again...).
  static const optIn = {
    'shader-cache': 'Graphics shader caches',
    'app-steam-shaders': 'Steam shader caches',
    'app-vrchat-cache': 'VRChat avatar and world cache',
    'spotify-cache': 'Spotify cache',
    'dev-cache': 'npm / pip / NuGet caches',
    'app-adobe-media-cache': 'Adobe media cache',
    'old-installers': 'Old installers in Downloads',
  };

  @override
  void initState() {
    super.initState();
    _drives();
    _sensors();
  }

  Future<void> _run(String key, Future<void> Function() work) async {
    setState(() => busy.add(key));
    try {
      await work();
    } finally {
      if (mounted) setState(() => busy.remove(key));
    }
  }

  Future<void> _drives() => _run('drives', () async {
        final result = await store.runTool('storage.drives');
        if (result is Map) {
          drives = (result['drives'] as List?) ?? [];
          recycle = (result['recycleBin'] as Map?)?.cast<String, dynamic>();
        }
      });

  Future<void> _scan() => _run('scan', () async {
        final result = await store.runTool('storage.scan',
            {'path': scanPath, 'seconds': 60}, 'Scanned $scanPath');
        if (result is Map) scan = result.cast<String, dynamic>();
      });

  /// The whole PC (Windows-wide places and every program), or leftovers on one drive or share.
  Future<void> _plan({String? root}) => _run('plan', () async {
        planRoot = root;
        final result = await store.runTool(
            'storage.cleanup.plan',
            root != null
                ? {
                    'roots': [root]
                  }
                : {
                    if (extras.isNotEmpty)
                      'categories': ['general', 'programs', ...extras],
                  },
            root != null ? 'Looked for leftovers on $root' : 'Looked for junk');
        if (result is Map) {
          plan = result.cast<String, dynamic>();
          cleaned = null;
          chosen
            ..clear()
            ..addAll(((plan!['categories'] as List?) ?? [])
                .where((c) => (c['files'] as num? ?? 0) > 0)
                .map((c) => c['id'].toString()));
        }
      });

  Future<void> _apply() => _run('apply', () async {
        final result = await store.runTool(
            'storage.cleanup.apply',
            {'planId': plan!['planId'], 'categories': chosen.toList()},
            'Cleaned up');
        if (result is Map) {
          cleaned = result.cast<String, dynamic>();
          plan = null;
          await _drives();
        }
      });

  Future<void> _sensors() => _run('sensors', () async {
        try {
          final result =
              await store.client.runTool('hardware.sensors', {'limit': 200});
          if (result is Map) sensors = result.cast<String, dynamic>();
        } catch (e) {
          sensors = {'error': e.toString()};
        }
      });

  Future<void> _installSensors() => _run('lhm', () async {
        try {
          final r =
              await store.client.postJson('/api/v1/hardware/sensors/install');
          store.showPopup(HudPopup(
              title: 'Sensor library installed',
              body: 'LibreHardwareMonitor ${r['version']} (SHA-256 checked).',
              icon: Icons.check_circle_outline,
              color: Hud.green));
        } catch (e) {
          store.showPopup(HudPopup(
              title: 'Sensor library',
              body: e.toString(),
              icon: Icons.error_outline,
              color: Hud.red));
        }
        await _sensors();
      });

  Future<void> _crashes() => _run('crashes', () async {
        final result = await store.runTool('hardware.crashes', {'days': 14});
        if (result is Map) crashes = result.cast<String, dynamic>();
      });

  Widget _spinner(String key) => busy.contains(key)
      ? const SizedBox(
          width: 14,
          height: 14,
          child: CircularProgressIndicator(strokeWidth: 2, color: Hud.cyan))
      : const SizedBox.shrink();

  @override
  Widget build(BuildContext context) {
    return ListView(children: [
      HudPanel(
        title: 'Drives',
        icon: Icons.storage,
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
          _spinner('drives'),
          IconButton(
              onPressed: _drives,
              icon: const Icon(Icons.refresh, color: Hud.cyan, size: 18)),
        ]),
        child: Column(children: [
          for (final d in drives)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(children: [
                SizedBox(
                    width: 50,
                    child: Text(d['drive'].toString(),
                        style: Hud.title.copyWith(fontSize: 13))),
                Expanded(
                  child: LinearProgressIndicator(
                    value: ((d['usedPercent'] as num?) ?? 0) / 100,
                    minHeight: 8,
                    color: ((d['usedPercent'] as num?) ?? 0) > 90
                        ? Hud.red
                        : ((d['usedPercent'] as num?) ?? 0) > 75
                            ? Hud.amber
                            : Hud.cyan,
                    backgroundColor: Hud.panelHi,
                  ),
                ),
                const SizedBox(width: 12),
                Text(
                    '${d['freeGB']} GB free of ${d['totalGB']} GB'
                    '${d['kind'] != null && d['kind'] != 'local' ? ' · ${d['kind']}' : ''}'
                    '${d['label'] != null ? ' · ${d['label']}' : ''}'
                    '${d['share'] != null ? ' (${d['share']})' : ''}',
                    style: Hud.label),
                const SizedBox(width: 12),
                HudButton(
                    label: 'Find leftovers',
                    dense: true,
                    onPressed: busy.contains('plan')
                        ? null
                        : () => _plan(root: d['drive'].toString())),
                const SizedBox(width: 6),
                HudButton(
                    label: 'Scan',
                    dense: true,
                    onPressed: () {
                      scanPath = d['drive'].toString();
                      _scan();
                    }),
              ]),
            ),
          if (recycle != null)
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                    'Recycle Bin: ${recycle!['items']} items, ${_gb(recycle!['bytes'] as num?)}',
                    style: Hud.label),
              ),
            ),
        ]),
      ),
      const SizedBox(height: 12),
      HudPanel(
        title: scan == null ? 'What fills the drive' : 'Biggest in $scanPath',
        icon: Icons.donut_large,
        trailing: _spinner('scan'),
        child: scan == null
            ? Text(
                busy.contains('scan')
                    ? 'Scanning $scanPath (up to a minute)...'
                    : 'Press Scan on a drive to find the biggest folders and files. Scanning reads sizes only.',
                style: Hud.label)
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(scan!['summary']?.toString() ?? '', style: Hud.label),
                const SizedBox(height: 8),
                for (final f in ((scan!['folders'] as List?) ?? []).take(12))
                  _row(Icons.folder_outlined, f['path'].toString(),
                      f['size'].toString()),
                const Divider(color: Hud.faint),
                for (final f in ((scan!['files'] as List?) ?? []).take(8))
                  _row(Icons.insert_drive_file_outlined, f['path'].toString(),
                      f['size'].toString()),
                if (((scan!['junk'] as Map?)?['files'] as num? ?? 0) > 0) ...[
                  const Divider(color: Hud.faint),
                  Text('Leftovers seen on the way: ${scan!['junk']['size']}',
                      style: const TextStyle(color: Hud.amber, fontSize: 13)),
                  for (final k in (scan!['junk']['kinds'] as List? ?? []))
                    _row(
                        Icons.auto_delete_outlined,
                        '${k['kind']}: ${k['files']} files, e.g. ${(k['examples'] as List?)?.first ?? ''}',
                        k['size'].toString()),
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: HudButton(
                        label: 'Plan cleanup of these leftovers',
                        icon: Icons.playlist_add_check,
                        dense: true,
                        onPressed: busy.contains('plan')
                            ? null
                            : () => _plan(root: scan!['root'].toString())),
                  ),
                ],
                for (final s in ((scan!['systemItems'] as List?) ?? []))
                  _row(Icons.info_outline, '${s['item']}: ${s['advice']}',
                      s['size'].toString()),
              ]),
      ),
      const SizedBox(height: 12),
      HudPanel(
        title: 'Clean up junk',
        icon: Icons.cleaning_services_outlined,
        trailing: _spinner(busy.contains('apply') ? 'apply' : 'plan'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text(
              'Like CCleaner: temp files, browser and app caches, every program\'s old logs, crash dumps '
              'and crash reports (Steam, Star Citizen, Epic, Discord, OBS, VRChat, NVIDIA driver installers...). '
              'Use Find leftovers on any drive (D:, USB, network) for its crash dumps, old logs and temp files. '
              'Windows\' own folders are never touched; documents, text files, keys, wallets and anything '
              'that looks like it holds passwords are never removed, and every file is checked again just before it goes.',
              style: TextStyle(color: Hud.dim, fontSize: 12)),
          const SizedBox(height: 8),
          if (plan == null) ...[
            Wrap(spacing: 6, runSpacing: 6, children: [
              for (final e in optIn.entries)
                FilterChip(
                  label: Text(e.value, style: const TextStyle(fontSize: 11)),
                  selected: extras.contains(e.key),
                  onSelected: (on) => setState(
                      () => on ? extras.add(e.key) : extras.remove(e.key)),
                ),
            ]),
            const SizedBox(height: 8),
            Row(children: [
              HudButton(
                  label: busy.contains('plan')
                      ? 'Looking (up to 2 minutes)...'
                      : 'Find junk on this PC',
                  icon: Icons.search,
                  onPressed: busy.contains('plan') ? null : () => _plan()),
            ]),
          ] else ...[
            if (planRoot != null)
              Text('Leftovers on $planRoot',
                  style: Hud.title.copyWith(fontSize: 13)),
            for (final c in (plan!['categories'] as List? ?? [])) ...[
              if (planRoot == null &&
                  (c == (plan!['categories'] as List).first ||
                      (plan!['categories'] as List)[
                                  (plan!['categories'] as List).indexOf(c) - 1]
                              ['group'] !=
                          c['group']))
                Padding(
                  padding: const EdgeInsets.only(top: 8, bottom: 2),
                  child: Text(
                      {
                            'general': 'Windows-wide places',
                            'programs': 'Programs',
                            'found': 'Found on drives'
                          }[c['group']] ??
                          '${c['group']}',
                      style: Hud.title.copyWith(fontSize: 12, color: Hud.cyan)),
                ),
              CheckboxListTile(
                dense: true,
                value: chosen.contains(c['id']),
                onChanged: (c['files'] as num? ?? 0) == 0
                    ? null
                    : (on) => setState(() => on == true
                        ? chosen.add(c['id'].toString())
                        : chosen.remove(c['id'].toString())),
                title: Text('${c['label']} · ${c['size']}',
                    style: const TextStyle(color: Hud.text, fontSize: 13)),
                subtitle: Text(
                    '${c['files']} files${(c['kept'] as num? ?? 0) > 0 ? ', ${c['kept']} kept safe' : ''}'
                    '${c['partial'] == true ? ' (stopped at the time limit; run again for more)' : ''}. ${c['why']}',
                    style: const TextStyle(color: Hud.dim, fontSize: 11)),
              ),
            ],
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Text(
                  'Total: ${plan!['total']}. Nothing has been removed yet.',
                  style: Hud.label),
            ),
            Row(children: [
              HudButton(
                  label: 'Clean selected',
                  icon: Icons.delete_sweep_outlined,
                  color: Hud.amber,
                  onPressed:
                      chosen.isEmpty || busy.contains('apply') ? null : _apply),
              const SizedBox(width: 8),
              HudButton(
                  label: 'Cancel',
                  onPressed: () => setState(() => plan = null)),
            ]),
          ],
          if (cleaned != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('Freed ${cleaned!['freed']}.',
                  style: const TextStyle(color: Hud.green)),
            ),
        ]),
      ),
      const SizedBox(height: 12),
      HudPanel(
        title: 'Hardware sensors',
        icon: Icons.thermostat,
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
          _spinner('sensors'),
          IconButton(
              onPressed: _sensors,
              icon: const Icon(Icons.refresh, color: Hud.cyan, size: 18)),
        ]),
        child: sensors == null
            ? const SizedBox.shrink()
            : sensors!['error'] != null
                ? Text(sensors!['error'].toString(), style: Hud.label)
                : sensors!['available'] == false
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                            Text('${sensors!['message']}', style: Hud.label),
                            if (sensors!['canInstall'] == true)
                              Padding(
                                padding: const EdgeInsets.only(top: 8),
                                child: HudButton(
                                    label: busy.contains('lhm')
                                        ? 'Installing...'
                                        : 'Install sensor library',
                                    icon: Icons.download_outlined,
                                    onPressed: busy.contains('lhm')
                                        ? null
                                        : _installSensors),
                              ),
                          ])
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                            Text(
                                'From ${sensors!['source'] ?? 'sensors'}${sensors!['note'] != null ? '. ${sensors!['note']}' : ''}',
                                style: const TextStyle(
                                    color: Hud.dim, fontSize: 11)),
                            const SizedBox(height: 6),
                            Wrap(spacing: 10, runSpacing: 8, children: [
                              for (final s in (sensors!['sensors'] as List? ??
                                      [])
                                  .where((s) => [
                                        'temperature',
                                        'fan',
                                        'load',
                                        'power'
                                      ].contains(
                                          s['type'].toString().toLowerCase()))
                                  .take(48))
                                Container(
                                  width: 210,
                                  padding: const EdgeInsets.all(8),
                                  decoration: BoxDecoration(
                                      color: Hud.panelHi.withValues(alpha: .5),
                                      border: Border.all(color: Hud.faint)),
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text('${s['device']}',
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                                color: Hud.dim, fontSize: 10)),
                                        Text('${s['name']}',
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                                color: Hud.text, fontSize: 12)),
                                        Text('${s['value']} ${s['unit']}',
                                            style: Hud.title
                                                .copyWith(fontSize: 16)),
                                      ]),
                                ),
                            ]),
                          ]),
      ),
      const SizedBox(height: 12),
      HudPanel(
        title: 'Crashes and stability (14 days)',
        icon: Icons.report_gmailerrorred,
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
          _spinner('crashes'),
          HudButton(label: 'Check', dense: true, onPressed: _crashes),
        ]),
        child: crashes == null
            ? Text(
                'Blue screens, unexpected restarts, app crashes, driver resets and disk errors.',
                style: Hud.label)
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                for (final e in ((crashes!['summary'] as Map?) ?? {}).entries)
                  Text('${e.value} × ${e.key}',
                      style: const TextStyle(color: Hud.text, fontSize: 13)),
                if (((crashes!['summary'] as Map?) ?? {}).isEmpty)
                  const Text('Nothing found. Stable.',
                      style: TextStyle(color: Hud.green)),
                const SizedBox(height: 6),
                for (final e in ((crashes!['events'] as List?) ?? []).take(15))
                  _row(
                      Icons.circle,
                      '${e['time'].toString().split('.').first.replaceAll('T', ' ')}  ${e['meaning']}: ${e['message']}',
                      e['source'].toString()),
                if (((crashes!['dumps'] as List?) ?? []).isNotEmpty)
                  Text('${(crashes!['dumps'] as List).length} crash dump files',
                      style: Hud.label),
              ]),
      ),
    ]);
  }

  Widget _row(IconData icon, String text, String trailing) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(children: [
          Icon(icon, size: 12, color: Hud.dim),
          const SizedBox(width: 6),
          Expanded(
              child: Text(text,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: Hud.text, fontSize: 12))),
          const SizedBox(width: 8),
          Text(trailing, style: Hud.label),
        ]),
      );
}

/// The running game, its profile, keybinds and voice commands as buttons.
class GamesPage extends StatefulWidget {
  const GamesPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<GamesPage> createState() => _GamesPageState();
}

class _GamesPageState extends State<GamesPage> {
  JarvisStore get store => widget.store;
  Map<String, dynamic>? status;
  Map<String, dynamic>? commands;

  /// null: follow whichever supported game is running. Otherwise a game picked to look at.
  String? picked;
  String filter = '';
  String? category;
  Timer? poll;
  String? shownGame;

  @override
  void initState() {
    super.initState();
    _load();
    // New games turn on by themselves: check what is running every 10 seconds.
    poll =
        Timer.periodic(const Duration(seconds: 10), (_) => _load(quiet: true));
  }

  @override
  void dispose() {
    poll?.cancel();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    dynamic s;
    try {
      s = quiet
          ? await store.client
              .runTool('game.status', {if (picked != null) 'game': picked})
          : await store
              .runTool('game.status', {if (picked != null) 'game': picked});
    } catch (_) {
      return;
    }
    if (s is! Map) return;
    status = s.cast<String, dynamic>();
    final active = status!['active'];
    final id = active is Map ? active['id'].toString() : null;
    if (id == null) {
      commands = null;
      shownGame = null;
    } else if (id != shownGame || !quiet) {
      // Commands load only for the game shown, and again only when it changes.
      try {
        final c = await store.client
            .runTool('game.commands', {'game': id, 'limit': 300});
        if (c is Map) commands = c.cast<String, dynamic>();
        shownGame = id;
        category = null;
      } catch (_) {}
    }
    if (mounted) setState(() {});
  }

  void _pick(String? id) {
    picked = id;
    shownGame = null;
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final active = status?['active'] as Map?;
    final other = status?['other'] as Map?;
    final games = (status?['games'] as List?) ?? [];
    final features =
        ((active?['features'] as List?) ?? []).map((f) => '$f').toSet();
    final running = active?['running'] == true;
    final list = ((commands?['commands'] as List?) ?? [])
        .where((c) =>
            (category == null || c['category'] == category) &&
            (filter.isEmpty || c['phrase'].toString().contains(filter)))
        .toList();
    final categories = {
      for (final c in (commands?['commands'] as List?) ?? [])
        c['category'].toString()
    }.toList()
      ..sort();
    final labels =
        ((active?['profileLabels'] as Map?) ?? {}).cast<String, dynamic>();

    return ListView(children: [
      HudPanel(
        title: 'Game',
        icon: Icons.sports_esports,
        trailing: IconButton(
            onPressed: _load,
            icon: const Icon(Icons.refresh, color: Hud.cyan, size: 18)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Wrap(spacing: 8, runSpacing: 6, children: [
            ChoiceChip(
              label: const Text('Auto-detect'),
              selected: picked == null,
              onSelected: (_) => _pick(null),
            ),
            for (final g in games)
              ChoiceChip(
                label: Text('${g['name']}'),
                selected: picked == g['id'],
                onSelected: (_) => _pick('${g['id']}'),
              ),
          ]),
          const SizedBox(height: 10),
          if (active != null)
            Text(
                running
                    ? '${active['name']} is running: its features are on.'
                    : '${active['name']} is not running. You can look through its commands; they work once the game is running.',
                style: TextStyle(
                    color: running ? Hud.green : Hud.amber, fontSize: 13))
          else if (other != null)
            Text(
                'Playing ${other['name']}. Jarvis has no commands for this game yet, so its options are hidden. '
                'Supported games: ${games.map((g) => g['name']).join(', ')}.',
                style: const TextStyle(color: Hud.amber, fontSize: 13))
          else
            Text(
                'No supported game is running. Start one and its features turn on here by themselves. '
                'Supported: ${games.isEmpty ? 'none yet' : games.map((g) => g['name']).join(', ')}.',
                style: Hud.label),
        ]),
      ),
      if (active != null) ...[
        const SizedBox(height: 12),
        HudPanel(
          title: '${active['name']}${running ? ' · running' : ''}',
          icon: Icons.videogame_asset_outlined,
          highlight: running,
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (active['hint'] != null)
              Text('${active['hint']}', style: Hud.label),
            if (features.contains('profiles') &&
                ((active['profiles'] as List?) ?? []).isNotEmpty) ...[
              const SizedBox(height: 8),
              Wrap(spacing: 8, children: [
                for (final p in (active['profiles'] as List))
                  ChoiceChip(
                    label: Text('${labels[p] ?? p}'),
                    selected: active['profile'] == p,
                    onSelected: (_) async {
                      await store.runTool(
                          'game.profile', {'profile': p, 'game': active['id']});
                      shownGame = null;
                      _load();
                    },
                  ),
              ]),
            ],
            if (features.contains('keymap')) ...[
              const SizedBox(height: 6),
              Text(
                  status?['keymap'] == null
                      ? 'Keybinds: built-in defaults (no keybind file of yours found)'
                      : 'Keybinds: ${status!['keymap']} (${status!['boundFromKeymap']} actions bound)',
                  style: const TextStyle(color: Hud.dim, fontSize: 11)),
            ],
          ]),
        ),
        if (features.contains('voice-commands')) ...[
          const SizedBox(height: 12),
          HudPanel(
            title: 'Commands (${list.length})',
            icon: Icons.record_voice_over_outlined,
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              TextField(
                style: const TextStyle(color: Hud.text),
                decoration: const InputDecoration(
                    hintText: 'Filter',
                    isDense: true,
                    prefixIcon: Icon(Icons.search, size: 16)),
                onChanged: (v) => setState(() => filter = v.toLowerCase()),
              ),
              const SizedBox(height: 8),
              Wrap(spacing: 6, runSpacing: 6, children: [
                ChoiceChip(
                    label: const Text('all'),
                    selected: category == null,
                    onSelected: (_) => setState(() => category = null)),
                for (final c in categories)
                  ChoiceChip(
                      label: Text(c),
                      selected: category == c,
                      onSelected: (_) => setState(() => category = c)),
              ]),
              const SizedBox(height: 10),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final c in list.take(200))
                  Tooltip(
                    message:
                        'Keys: ${c['keys']}${c['fromKeymap'] == true ? ' (your keybinds)' : ''}',
                    child: HudButton(
                      label: c['phrase'].toString(),
                      dense: true,
                      color: c['custom'] == true ? Hud.purple : Hud.cyan,
                      onPressed: running
                          ? () => store.runTool(
                              'game.run',
                              {
                                'command': c['phrase'],
                                'game': active['id'],
                                'waitForFocusSeconds': 5
                              },
                              'Game: ${c['phrase']}')
                          : null,
                    ),
                  ),
              ]),
            ]),
          ),
        ],
      ],
      ConsolesPanel(store: store),
    ]);
  }
}
