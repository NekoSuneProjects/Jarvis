import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// About updates: this version, the newest on GitHub, its download for this
/// system, and the automatic check switch.
Future<void> showUpdateDialog(BuildContext context, JarvisStore store) {
  return showDialog<void>(
    context: context,
    builder: (context) => _UpdateDialog(store: store),
  );
}

Future<void> _open(String? url) async {
  if (url == null || url.isEmpty) return;
  await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
}

class _UpdateDialog extends StatefulWidget {
  const _UpdateDialog({required this.store});

  final JarvisStore store;

  @override
  State<_UpdateDialog> createState() => _UpdateDialogState();
}

class _UpdateDialogState extends State<_UpdateDialog> {
  bool checking = false;

  Future<void> _check() async {
    setState(() => checking = true);
    await widget.store.checkUpdates(force: true);
    if (mounted) setState(() => checking = false);
  }

  @override
  Widget build(BuildContext context) {
    final update = widget.store.update ?? const {};
    final available = update['available'] == true;
    final enabled = update['enabled'] != false;
    final asset = update['asset'] as Map?;
    final notes = '${update['notes'] ?? ''}'.trim();
    final error = update['error'];
    return AlertDialog(
      backgroundColor: Hud.panel,
      title: Row(children: [
        Icon(available ? Icons.system_update_alt : Icons.verified_outlined,
            color: available ? Hud.amber : Hud.green),
        const SizedBox(width: 10),
        Text(
            available
                ? 'NekoSune Jarvis ${update['latest']} is out'
                : 'NekoSune Jarvis is up to date',
            style: const TextStyle(color: Hud.text)),
      ]),
      content: SizedBox(
        width: 520,
        child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                  'This version: ${update['current'] ?? '?'}'
                  '${update['latest'] != null ? '   ·   Newest: ${update['latest']}' : ''}',
                  style: Hud.label),
              if (error != null) ...[
                const SizedBox(height: 6),
                Text('Last check failed: $error',
                    style: const TextStyle(color: Hud.amber, fontSize: 12)),
              ],
              if (available && notes.isNotEmpty) ...[
                const SizedBox(height: 12),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 260),
                  child: SingleChildScrollView(
                    child: SelectableText(notes,
                        style: const TextStyle(color: Hud.text, fontSize: 12)),
                  ),
                ),
              ],
              const SizedBox(height: 12),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: enabled,
                title: const Text('Check for new versions automatically',
                    style: TextStyle(color: Hud.text, fontSize: 13)),
                subtitle: Text('Asks GitHub Releases every 6 hours',
                    style: Hud.label),
                onChanged: (value) async {
                  await widget.store.setUpdateChecks(value);
                  if (mounted) setState(() {});
                },
              ),
            ]),
      ),
      actions: [
        TextButton(
            onPressed: checking ? null : _check,
            child: Text(checking ? 'Checking...' : 'Check now')),
        if (available && update['url'] != null)
          TextButton(
              onPressed: () => _open('${update['url']}'),
              child: const Text('Release page')),
        if (available && asset != null)
          TextButton(
              onPressed: () => _open('${asset['url']}'),
              child: Text('Download ${asset['name']}')),
        TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close')),
      ],
    );
  }
}
