import 'dart:async';
import 'package:flutter/material.dart';
import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// Every setting in the core's .env, editable: grouped, searchable, checked by
/// the core before saving, and reloaded by itself when the file changes
/// (also when it is edited outside the app or an update adds settings).
class CoreSettingsPage extends StatefulWidget {
  const CoreSettingsPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<CoreSettingsPage> createState() => _CoreSettingsPageState();
}

class _CoreSettingsPageState extends State<CoreSettingsPage> {
  JarvisStore get store => widget.store;
  Map<String, dynamic>? data;
  String? error;
  String filter = '';
  bool saving = false;
  bool restartNeeded = false;
  int seenVersion = -1;

  /// Changes not saved yet: key to new value (null puts the default back).
  final Map<String, String?> changes = {};
  final Map<String, TextEditingController> fields = {};

  @override
  void initState() {
    super.initState();
    seenVersion = store.coreSettingsVersion;
    store.addListener(_onStore);
    _load();
  }

  @override
  void dispose() {
    store.removeListener(_onStore);
    for (final c in fields.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _onStore() {
    if (store.coreSettingsVersion == seenVersion) return;
    seenVersion = store.coreSettingsVersion;
    _load(keepChanges: true);
  }

  Future<void> _load({bool keepChanges = false}) async {
    try {
      final d = await store.client.getJson('/api/v1/core/settings');
      data = d;
      error = null;
      restartNeeded = restartNeeded || d['restartNeeded'] == true;
      if (!keepChanges) changes.clear();
      for (final s in _all()) {
        final key = s['key'] as String;
        final shown = changes.containsKey(key)
            ? (changes[key] ?? '')
            : '${s['value'] ?? ''}';
        final c = fields.putIfAbsent(key, () => TextEditingController());
        if (!changes.containsKey(key) && c.text != shown) c.text = shown;
      }
    } catch (e) {
      error = '$e';
    }
    if (mounted) setState(() {});
  }

  Iterable<Map<String, dynamic>> _all() sync* {
    for (final g in (data?['groups'] as List?) ?? []) {
      for (final s in (g['settings'] as List?) ?? []) {
        yield (s as Map).cast<String, dynamic>();
      }
    }
  }

  void _change(Map<String, dynamic> s, String? value) {
    final key = s['key'] as String;
    if (value != null && value == '${s['value']}' && s['secret'] != true) {
      changes.remove(key);
    } else if (s['secret'] == true && value == '') {
      changes.remove(key);
    } else {
      changes[key] = value;
    }
    setState(() {});
  }

  void _say(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _save() async {
    setState(() => saving = true);
    try {
      await store.client.postJson('/api/v1/core/settings', {'values': changes});
      changes.clear();
      restartNeeded = true;
      _say('Saved. Restart the core to apply.');
      await _load();
    } catch (e) {
      _say('$e');
    }
    if (mounted) setState(() => saving = false);
  }

  Future<void> _restart() async {
    try {
      await store.client.postJson('/api/v1/core/restart', {});
      restartNeeded = false;
      _say('Restarting the core...');
      // Wait for it to come back, then reload.
      for (var i = 0; i < 40; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 750));
        try {
          await store.client.getJson('/api/v1/core/settings');
          break;
        } catch (_) {}
      }
      await _load();
      unawaited(store.refresh());
    } catch (e) {
      _say('$e');
    }
  }

  Widget _editor(Map<String, dynamic> s) {
    final key = s['key'] as String;
    final kind = s['kind'];
    final changed = changes.containsKey(key);
    final value =
        changed ? (changes[key] ?? '${s['default']}') : '${s['value']}';
    final secret = s['secret'] == true;
    if (kind == 'switch') {
      return Switch(
          value: value.toLowerCase() == 'true',
          onChanged: (v) => _change(s, v ? 'true' : 'false'));
    }
    if (kind == 'choice') {
      final choices = ((s['choices'] as List?) ?? []).map((c) => '$c').toList();
      return DropdownButton<String>(
        value: choices.contains(value) ? value : null,
        dropdownColor: Hud.panel,
        style: const TextStyle(color: Hud.text),
        items: [
          for (final c in choices) DropdownMenuItem(value: c, child: Text(c))
        ],
        onChanged: (v) => _change(s, v),
      );
    }
    final c = fields.putIfAbsent(key, () => TextEditingController(text: value));
    return SizedBox(
      width: kind == 'number' ? 140 : 360,
      child: TextField(
        controller: c,
        obscureText: secret,
        style: const TextStyle(color: Hud.text, fontSize: 13),
        keyboardType:
            kind == 'number' ? TextInputType.number : TextInputType.text,
        decoration: InputDecoration(
          isDense: true,
          hintText: secret
              ? (s['inFile'] == true ? 'Set (type to replace)' : 'Not set')
              : (s['default'] == '' ? null : 'Default: ${s['default']}'),
          hintStyle: const TextStyle(color: Hud.faint),
        ),
        onChanged: (v) => _change(s, v),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final groups = (data?['groups'] as List?) ?? [];
    final wanted = filter.toLowerCase();
    bool matches(Map s) =>
        wanted.isEmpty ||
        '${s['key']} ${s['help'] ?? ''}'.toLowerCase().contains(wanted);

    return ListView(children: [
      HudPanel(
        title: 'Core Settings',
        icon: Icons.tune,
        trailing: IconButton(
            onPressed: () => _load(),
            icon: const Icon(Icons.refresh, color: Hud.cyan, size: 18)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(
              data == null
                  ? (error ?? 'Loading...')
                  : 'Saved in ${data!['file']}. This page updates by itself when the file changes.',
              style: const TextStyle(color: Hud.dim, fontSize: 12)),
          const SizedBox(height: 10),
          Wrap(
              spacing: 8,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                SizedBox(
                  width: 280,
                  child: TextField(
                    style: const TextStyle(color: Hud.text),
                    decoration: const InputDecoration(
                        isDense: true,
                        prefixIcon: Icon(Icons.search, size: 18),
                        hintText: 'Find a setting'),
                    onChanged: (v) => setState(() => filter = v),
                  ),
                ),
                HudButton(
                    label: saving
                        ? 'Saving...'
                        : changes.isEmpty
                            ? 'No changes'
                            : 'Save ${changes.length} change${changes.length == 1 ? '' : 's'}',
                    icon: Icons.save_outlined,
                    onPressed: changes.isEmpty || saving ? null : _save),
                if (changes.isNotEmpty)
                  HudButton(
                      label: 'Undo',
                      icon: Icons.undo,
                      color: Hud.dim,
                      onPressed: () => _load()),
                HudButton(
                    label: 'Restart core',
                    icon: Icons.restart_alt,
                    color: restartNeeded ? Hud.amber : Hud.dim,
                    onPressed: _restart),
              ]),
          if (restartNeeded)
            const Padding(
              padding: EdgeInsets.only(top: 8),
              child: Text('Settings changed. Restart the core to apply them.',
                  style: TextStyle(color: Hud.amber)),
            ),
        ]),
      ),
      for (final g in groups)
        if (((g['settings'] as List?) ?? []).any((s) => matches(s as Map)))
          HudPanel(
            title: '${g['title']}',
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final raw in (g['settings'] as List))
                if (matches(raw as Map))
                  Builder(builder: (context) {
                    final s = raw.cast<String, dynamic>();
                    final changed = changes.containsKey(s['key']);
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(children: [
                                      Flexible(
                                        child: Text('${s['key']}',
                                            style: TextStyle(
                                                color: changed
                                                    ? Hud.amber
                                                    : Hud.text,
                                                fontFamily: 'monospace',
                                                fontSize: 13)),
                                      ),
                                      if (s['inFile'] == true && !changed)
                                        IconButton(
                                          tooltip: 'Use the default',
                                          visualDensity: VisualDensity.compact,
                                          icon: const Icon(
                                              Icons.settings_backup_restore,
                                              size: 16,
                                              color: Hud.dim),
                                          onPressed: () => _change(s, null),
                                        ),
                                    ]),
                                    if (s['help'] != null)
                                      Text('${s['help']}',
                                          style: const TextStyle(
                                              color: Hud.dim, fontSize: 12)),
                                    if (changed && changes[s['key']] == null)
                                      const Text('Goes back to the default',
                                          style: TextStyle(
                                              color: Hud.amber, fontSize: 12)),
                                  ]),
                            ),
                            const SizedBox(width: 12),
                            _editor(s),
                          ]),
                    );
                  }),
            ]),
          ),
    ]);
  }
}
