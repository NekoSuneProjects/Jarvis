import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// First-run setup, shown once after the boot intro (and from Settings):
/// what Jarvis calls you, your region (news, units) and your home town (weather).
Future<void> showFirstRunSetup(BuildContext context, JarvisStore store,
    {bool force = false}) async {
  Map<String, dynamic> status;
  try {
    status = await store.client.getJson('/api/v1/setup');
  } catch (_) {
    return; // The Core is not answering: ask next time.
  }
  if (status['done'] == true && !force) return;
  if (!context.mounted) return;
  await showDialog<void>(
    context: context,
    barrierDismissible: force,
    builder: (_) => _SetupDialog(store: store, status: status, force: force),
  );
}

class _SetupDialog extends StatefulWidget {
  const _SetupDialog(
      {required this.store, required this.status, required this.force});

  final JarvisStore store;
  final Map<String, dynamic> status;
  final bool force;

  @override
  State<_SetupDialog> createState() => _SetupDialogState();
}

class _SetupDialogState extends State<_SetupDialog> {
  late final name =
      TextEditingController(text: '${widget.status['name'] ?? 'sir'}');
  late final town =
      TextEditingController(text: '${widget.status['town'] ?? ''}');
  late String region = '${widget.status['region'] ?? 'gb'}';
  bool saving = false;
  String? error;

  List<Map<String, dynamic>> get regions =>
      ((widget.status['regions'] as List?) ?? [])
          .map((r) => (r as Map).cast<String, dynamic>())
          .toList();

  Future<void> _send(Map<String, dynamic> body) async {
    setState(() {
      saving = true;
      error = null;
    });
    try {
      await widget.store.client.postJson('/api/v1/setup', body);
      await widget.store.sounds.load();
      if (mounted) Navigator.pop(context);
    } catch (e) {
      setState(() {
        saving = false;
        error = '$e';
      });
    }
  }

  @override
  void dispose() {
    name.dispose();
    town.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final greetName = name.text.trim().isEmpty ? 'sir' : name.text.trim();
    return AlertDialog(
      backgroundColor: Hud.panel,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(6),
          side: BorderSide(color: Hud.cyan.withValues(alpha: 0.6))),
      title: Row(children: [
        const Icon(Icons.auto_awesome, color: Hud.cyan),
        const SizedBox(width: 10),
        Text(widget.force ? 'Name & region' : 'Welcome to Jarvis',
            style: const TextStyle(color: Hud.text)),
      ]),
      content: SizedBox(
        width: 480,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!widget.force)
              const Padding(
                padding: EdgeInsets.only(bottom: 14),
                child: Text(
                    'A few details so I can greet you properly. You can change them later in Settings.',
                    style: TextStyle(color: Hud.dim, fontSize: 12)),
              ),
            Text('What should I call you?', style: Hud.label),
            const SizedBox(height: 4),
            TextField(
              controller: name,
              autofocus: true,
              style: const TextStyle(color: Hud.text),
              decoration: const InputDecoration(
                  isDense: true, hintText: 'Your name, or sir, ma\'am, boss'),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 6),
            Wrap(spacing: 6, children: [
              for (final pick in ['sir', 'ma\'am', 'boss'])
                ActionChip(
                  label: Text(pick, style: const TextStyle(fontSize: 11)),
                  onPressed: () => setState(() => name.text = pick),
                ),
            ]),
            const SizedBox(height: 4),
            Text('"Welcome home, $greetName."  "Good morning, $greetName."',
                style: const TextStyle(color: Hud.cyanBright, fontSize: 12)),
            const SizedBox(height: 16),
            Text('Where are you?', style: Hud.label),
            const SizedBox(height: 4),
            DropdownButtonFormField<String>(
              initialValue:
                  regions.any((r) => r['id'] == region) ? region : null,
              dropdownColor: Hud.panel,
              isDense: true,
              style: const TextStyle(color: Hud.text),
              items: [
                for (final r in regions)
                  DropdownMenuItem(
                      value: '${r['id']}', child: Text('${r['name']}')),
              ],
              onChanged: (v) => setState(() => region = v ?? region),
            ),
            const SizedBox(height: 4),
            const Text('Used for your news, and for Celsius or Fahrenheit.',
                style: TextStyle(color: Hud.dim, fontSize: 11)),
            const SizedBox(height: 16),
            Text('Home town (optional)', style: Hud.label),
            const SizedBox(height: 4),
            TextField(
              controller: town,
              style: const TextStyle(color: Hud.text),
              decoration: const InputDecoration(
                  isDense: true, hintText: 'e.g. Manchester'),
            ),
            const SizedBox(height: 4),
            const Text('For the weather in your morning briefing.',
                style: TextStyle(color: Hud.dim, fontSize: 11)),
            if (error != null)
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Text(error!,
                    style: const TextStyle(color: Hud.red, fontSize: 12)),
              ),
          ],
        ),
      ),
      actions: [
        if (!widget.force)
          TextButton(
              onPressed: saving ? null : () => _send({'skip': true}),
              child: const Text('Skip')),
        if (widget.force)
          TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel')),
        HudButton(
          label: saving ? 'Saving...' : 'Save',
          icon: Icons.check,
          onPressed: saving
              ? null
              : () => _send({
                    'name': name.text.trim(),
                    'region': region,
                    // Only a new town: the saved one (often just "Home") stays as it is.
                    if (town.text.trim().isNotEmpty &&
                        town.text.trim() != '${widget.status['town'] ?? ''}')
                      'town': town.text.trim(),
                  }),
        ),
      ],
    );
  }
}
