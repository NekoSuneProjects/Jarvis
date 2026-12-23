import 'dart:convert';

import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';
import 'home.dart';
import 'pages.dart';

/// Lists the AI provider profiles (the one from .env plus saved ones), switches
/// between them, and adds or edits them: OpenAI, any OpenAI-compatible API,
/// Anthropic, Gemini, Groq, OpenRouter, LM Studio, llama.cpp, Ollama or a custom
/// HTTP API.
class AiProvidersPage extends StatefulWidget {
  const AiProvidersPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<AiProvidersPage> createState() => _AiProvidersPageState();
}

class _AiProvidersPageState extends State<AiProvidersPage> {
  /// The profile being edited; null with [creating] false shows no form.
  Map<String, dynamic>? editing;
  bool creating = false;
  final testing = <String>{};
  final results = <String, Map<String, dynamic>>{};

  JarvisStore get store => widget.store;

  @override
  void initState() {
    super.initState();
    store.refreshAi();
  }

  void _open([Map<String, dynamic>? profile]) => setState(() {
        editing = profile;
        creating = profile == null;
      });

  void _close() => setState(() {
        editing = null;
        creating = false;
      });

  Future<void> _test(String id) async {
    setState(() => testing.add(id));
    try {
      final result = await store.client.testAiProfile({'id': id});
      results[id] = result;
    } catch (e) {
      results[id] = {'ok': false, 'error': e.toString()};
    }
    if (mounted) setState(() => testing.remove(id));
  }

  Future<void> _delete(Map<String, dynamic> profile) async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: Hud.panel,
        title: Text('Remove ${profile['label']}?',
            style: const TextStyle(color: Hud.text)),
        content: const Text('Its saved API key is removed too.',
            style: TextStyle(color: Hud.dim)),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Remove', style: TextStyle(color: Hud.red))),
        ],
      ),
    );
    if (yes != true) return;
    try {
      await store.client.deleteAiProfile(profile['id'].toString());
      if (editing?['id'] == profile['id']) _close();
      await store.refreshAi();
    } catch (e) {
      _fail('Could not remove', e);
    }
  }

  void _fail(String title, Object e) => store.showPopup(HudPopup(
      title: title,
      body: e.toString(),
      color: Hud.red,
      icon: Icons.error_outline));

  String _resultLine(Map<String, dynamic> r) {
    if (r['error'] != null) return r['error'].toString();
    final chat = r['chat'] as Map<String, dynamic>?;
    if (chat != null) {
      return chat['ok'] == true
          ? 'Replied "${chat['text']}" in ${chat['latencyMs']} ms (${chat['model'] ?? r['model']})'
          : 'Chat failed: ${chat['error']}';
    }
    final health = r['health'] as Map<String, dynamic>?;
    return health?['ok'] == true
        ? 'Reachable'
        : '${health?['error'] ?? 'Not reachable'}';
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final info = store.aiProfiles;
        final profiles = (info?['profiles'] as List<dynamic>? ?? [])
            .cast<Map<String, dynamic>>();
        final presets = (info?['presets'] as List<dynamic>? ?? [])
            .cast<Map<String, dynamic>>();

        final list = HudPanel(
          title: 'AI Providers',
          icon: Icons.psychology_outlined,
          trailing: Row(mainAxisSize: MainAxisSize.min, children: [
            HudButton(
                label: 'Add provider',
                icon: Icons.add,
                dense: true,
                onPressed: presets.isEmpty ? null : () => _open()),
            IconButton(
              tooltip: 'Refresh',
              visualDensity: VisualDensity.compact,
              onPressed: store.refreshAi,
              icon: const Icon(Icons.refresh, size: 18, color: Hud.dim),
            ),
          ]),
          child: info == null
              ? const HudEmpty(
                  'The Core did not return AI profiles. Is it up to date, and are you signed in as an admin?')
              : ListView(children: [
                  Text(
                      'Active: ${profiles.where((p) => p['active'] == true).map((p) => p['label']).join()}'
                      '${info['model'] != null ? '  ·  model ${info['model']}' : ''}',
                      style: const TextStyle(color: Hud.cyan, fontSize: 13)),
                  const SizedBox(height: 10),
                  for (final p in profiles) _profileCard(p),
                ]),
        );

        final form = (editing != null || creating) && presets.isNotEmpty
            ? _ProfileEditor(
                key: ValueKey(editing?['id'] ?? 'new'),
                store: store,
                presets: presets,
                profile: editing,
                onDone: () async {
                  _close();
                  await store.refreshAi();
                },
                onCancel: _close,
              )
            : const HudPanel(
                title: 'Provider settings',
                icon: Icons.tune,
                child: HudEmpty(
                    'Pick a provider to edit, or press "Add provider".\n\n'
                    'Your OpenAI key, a custom OpenAI-compatible API, Anthropic, Gemini, '
                    'Groq, OpenRouter, LM Studio, llama.cpp, Ollama or any HTTP API can be '
                    'saved here and switched between while Jarvis runs. '
                    'Keys are kept in the Core\'s encrypted vault.'),
              );
        return twoColumns(list, form);
      },
    );
  }

  Widget _profileCard(Map<String, dynamic> p) {
    final id = p['id'].toString();
    final active = p['active'] == true;
    final builtIn = p['builtIn'] == true;
    final (icon, tint) =
        AiProvidersPanel.look('${p['provider']} ${p['label']}');
    final result = results[id];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: HudTile(
        active: active,
        onTap: builtIn ? null : () => _open(p),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(icon, color: tint, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(p['label'].toString(),
                        style: const TextStyle(
                            color: Colors.white, fontWeight: FontWeight.w600)),
                    Text(
                      [
                        p['provider'],
                        p['model'],
                        p['baseUrl'],
                        if (p['hasKey'] == true) 'key saved'
                      ]
                          .whereType<Object>()
                          .where((v) => '$v'.isNotEmpty)
                          .join(' · '),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Hud.label,
                    ),
                  ]),
            ),
            if (active)
              const Text('ACTIVE',
                  style: TextStyle(
                      color: Hud.green, fontSize: 11, letterSpacing: 1.5))
            else if (p['backup'] == true)
              const Text('BACKUP',
                  style: TextStyle(
                      color: Hud.amber, fontSize: 11, letterSpacing: 1.5)),
          ]),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            if (!active)
              HudButton(
                  label: 'Use this',
                  icon: Icons.power_settings_new,
                  dense: true,
                  color: Hud.green,
                  onPressed: () => store.activateAiProfile(id)),
            if (!active)
              HudButton(
                  label: p['backup'] == true ? 'Backup (on)' : 'Use as backup',
                  icon: Icons.support_outlined,
                  dense: true,
                  color: p['backup'] == true ? Hud.amber : Hud.cyan,
                  onPressed: () => store.setAiBackup(p['backup'] == true ? null : id)),
            HudButton(
                label: testing.contains(id) ? 'Testing...' : 'Test',
                icon: Icons.network_check,
                dense: true,
                onPressed: testing.contains(id) ? null : () => _test(id)),
            if (!builtIn) ...[
              HudButton(
                  label: 'Edit',
                  icon: Icons.edit_outlined,
                  dense: true,
                  onPressed: () => _open(p)),
              HudButton(
                  label: 'Remove',
                  icon: Icons.delete_outline,
                  dense: true,
                  color: Hud.red,
                  onPressed: () => _delete(p)),
            ],
          ]),
          if (result != null) ...[
            const SizedBox(height: 6),
            Text(_resultLine(result),
                style: TextStyle(
                    color: result['ok'] == true ? Hud.green : Hud.red,
                    fontSize: 12)),
          ],
          if (builtIn)
            const Padding(
              padding: EdgeInsets.only(top: 4),
              child: Text(
                  'Set in the Core\'s .env file (AI_PROVIDER and friends).',
                  style: TextStyle(color: Hud.faint, fontSize: 11)),
            ),
        ]),
      ),
    );
  }
}

class _ProfileEditor extends StatefulWidget {
  const _ProfileEditor({
    super.key,
    required this.store,
    required this.presets,
    required this.profile,
    required this.onDone,
    required this.onCancel,
  });

  final JarvisStore store;
  final List<Map<String, dynamic>> presets;
  final Map<String, dynamic>? profile;
  final Future<void> Function() onDone;
  final VoidCallback onCancel;

  @override
  State<_ProfileEditor> createState() => _ProfileEditorState();
}

class _ProfileEditorState extends State<_ProfileEditor> {
  late String provider =
      widget.profile?['provider']?.toString() ?? 'openai-compatible';
  late final label =
      TextEditingController(text: widget.profile?['label']?.toString() ?? '');
  late final baseUrl =
      TextEditingController(text: widget.profile?['baseUrl']?.toString() ?? '');
  late final model =
      TextEditingController(text: widget.profile?['model']?.toString() ?? '');
  final apiKey = TextEditingController();
  late final temperature = TextEditingController(
      text: widget.profile?['temperature']?.toString() ?? '');
  late final timeout = TextEditingController(
      text: widget.profile?['timeoutSeconds']?.toString() ?? '');
  late final headers = TextEditingController(
      text: widget.profile?['headers'] == null
          ? ''
          : const JsonEncoder.withIndent('  ')
              .convert(widget.profile!['headers']));
  late final requestTemplate = TextEditingController(
      text: widget.profile?['requestTemplate']?.toString() ?? '');
  late final responsePath = TextEditingController(
      text: widget.profile?['responsePath']?.toString() ?? '');
  late bool switchAfterSave = widget.profile == null;
  bool busy = false;
  String? message;
  bool messageOk = false;
  List<String> models = [];

  bool get editing => widget.profile != null;
  bool get hasKey => widget.profile?['hasKey'] == true;
  Map<String, dynamic> get preset =>
      widget.presets.firstWhere((p) => p['id'] == provider,
          orElse: () => widget.presets.first);

  @override
  void dispose() {
    for (final c in [
      label,
      baseUrl,
      model,
      apiKey,
      temperature,
      timeout,
      headers,
      requestTemplate,
      responsePath
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  /// The form as the Core's profile input; throws on bad JSON headers.
  Map<String, dynamic> _input() {
    final input = <String, dynamic>{
      if (editing) 'id': widget.profile!['id'],
      'label': label.text.trim().isEmpty ? preset['label'] : label.text.trim(),
      'provider': provider,
      if (baseUrl.text.trim().isNotEmpty) 'baseUrl': baseUrl.text.trim(),
      if (model.text.trim().isNotEmpty) 'model': model.text.trim(),
      if (temperature.text.trim().isNotEmpty)
        'temperature': double.parse(temperature.text.trim()),
      if (int.tryParse(timeout.text.trim()) != null)
        'timeoutSeconds': int.parse(timeout.text.trim()).clamp(5, 600),
    };
    // A blank key keeps the saved one; a new value replaces it.
    if (apiKey.text.isNotEmpty) input['apiKey'] = apiKey.text;
    if (headers.text.trim().isNotEmpty) {
      final decoded = jsonDecode(headers.text);
      if (decoded is! Map) {
        throw const FormatException('Headers must be a JSON object');
      }
      input['headers'] = decoded.map((k, v) => MapEntry('$k', '$v'));
    }
    if (provider == 'custom-http') {
      if (requestTemplate.text.trim().isNotEmpty) {
        input['requestTemplate'] = requestTemplate.text;
      }
      if (responsePath.text.trim().isNotEmpty) {
        input['responsePath'] = responsePath.text.trim();
      }
    }
    return input;
  }

  Future<void> _run(
      String what, Future<void> Function(Map<String, dynamic>) action) async {
    Map<String, dynamic> input;
    try {
      input = _input();
    } catch (e) {
      setState(() {
        message = 'Check the form: $e';
        messageOk = false;
      });
      return;
    }
    setState(() {
      busy = true;
      message = '$what...';
      messageOk = true;
    });
    try {
      await action(input);
    } catch (e) {
      if (mounted) {
        setState(() {
          message = e.toString();
          messageOk = false;
        });
      }
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> _fetchModels() =>
      _run('Asking the server for its models', (input) async {
        final list = await widget.store.client.aiProfileModels(input);
        final ids = [
          for (final m in list)
            (m is Map ? (m['id'] ?? m['name']) : m).toString()
        ]..sort();
        setState(() {
          models = ids;
          message = ids.isEmpty
              ? 'The server did not list any models; type the name instead.'
              : '${ids.length} models found: pick one below.';
          messageOk = ids.isNotEmpty;
        });
      });

  Future<void> _test() => _run('Testing', (input) async {
        final r = await widget.store.client.testAiProfile(input);
        final chat = r['chat'] as Map<String, dynamic>?;
        setState(() {
          messageOk = r['ok'] == true;
          message = chat == null
              ? (messageOk
                  ? 'Reachable'
                  : 'Not reachable: ${r['health']?['error']}')
              : chat['ok'] == true
                  ? 'Works: replied "${chat['text']}" in ${chat['latencyMs']} ms'
                  : 'Chat failed: ${chat['error']}';
        });
      });

  Future<void> _save() => _run('Saving', (input) async {
        final saved = await widget.store.client.saveAiProfile(input);
        final id = (saved['profile'] as Map<String, dynamic>)['id'].toString();
        if (switchAfterSave) await widget.store.client.activateAiProfile(id);
        widget.store.log('Saved AI provider ${input['label']}');
        await widget.onDone();
      });

  void _pickPreset(String id) {
    final old = preset;
    setState(() {
      provider = id;
      models = [];
      // Swap in the new preset's defaults unless the user typed their own.
      final next = preset;
      if (label.text.isEmpty || label.text == old['label']) {
        label.text = next['label'] ?? '';
      }
      if (baseUrl.text.isEmpty || baseUrl.text == old['baseUrl']) {
        baseUrl.text = next['baseUrl'] ?? '';
      }
      if (model.text.isEmpty || model.text == old['model']) {
        model.text = next['model'] ?? '';
      }
    });
  }

  Widget _field(String name, TextEditingController controller,
      {String? hint, bool secret = false, int lines = 1, String? help}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(name.toUpperCase(), style: Hud.label.copyWith(letterSpacing: 1.4)),
        const SizedBox(height: 4),
        TextField(
          controller: controller,
          obscureText: secret,
          minLines: lines,
          maxLines: lines,
          style: const TextStyle(color: Hud.text, fontSize: 13),
          decoration: InputDecoration(hintText: hint, isDense: true),
        ),
        if (help != null)
          Padding(
            padding: const EdgeInsets.only(top: 3),
            child: Text(help,
                style: const TextStyle(color: Hud.faint, fontSize: 11)),
          ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final needsKey = preset['requiresApiKey'] == true;
    return HudPanel(
      title: editing ? 'Edit ${widget.profile!['label']}' : 'Add AI provider',
      icon: Icons.tune,
      trailing: IconButton(
        tooltip: 'Close',
        visualDensity: VisualDensity.compact,
        onPressed: widget.onCancel,
        icon: const Icon(Icons.close, size: 18, color: Hud.dim),
      ),
      child: ListView(children: [
        Text('PROVIDER', style: Hud.label.copyWith(letterSpacing: 1.4)),
        const SizedBox(height: 6),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final p in widget.presets)
            ChoiceChip(
              label: Text(p['label'].toString()),
              selected: p['id'] == provider,
              onSelected: (_) => _pickPreset(p['id'].toString()),
              selectedColor: Hud.cyan.withValues(alpha: .25),
              backgroundColor: Hud.panelHi.withValues(alpha: .4),
              labelStyle: TextStyle(
                  color: p['id'] == provider ? Colors.white : Hud.dim,
                  fontSize: 12),
              side:
                  BorderSide(color: p['id'] == provider ? Hud.cyan : Hud.faint),
            ),
        ]),
        const SizedBox(height: 14),
        _field('Name', label, hint: preset['label']?.toString()),
        _field('Base URL', baseUrl,
            hint: preset['baseUrl']?.toString() ?? 'https://your-server/v1',
            help: provider == 'openai-compatible'
                ? 'Any server that speaks the OpenAI API: usually ends in /v1.'
                : null),
        _field(
          needsKey ? 'API key (required)' : 'API key (optional)',
          apiKey,
          secret: true,
          hint: hasKey ? 'Saved. Leave blank to keep it.' : 'sk-...',
        ),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              child: _field('Model', model,
                  hint: preset['model']?.toString() ?? 'model name')),
          const SizedBox(width: 8),
          Padding(
            padding: const EdgeInsets.only(top: 18),
            child: HudButton(
                label: 'Fetch models',
                icon: Icons.list_alt,
                dense: true,
                onPressed: busy ? null : _fetchModels),
          ),
        ]),
        if (models.isNotEmpty)
          Container(
            constraints: const BoxConstraints(maxHeight: 160),
            margin: const EdgeInsets.only(bottom: 10),
            decoration: BoxDecoration(
                border: Border.all(color: Hud.cyan.withValues(alpha: .25))),
            child: ListView(shrinkWrap: true, children: [
              for (final m in models)
                InkWell(
                  onTap: () => setState(() => model.text = m),
                  child: Padding(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                    child: Text(m,
                        style: TextStyle(
                            color: m == model.text ? Hud.cyan : Hud.text,
                            fontSize: 12.5)),
                  ),
                ),
            ]),
          ),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          collapsedIconColor: Hud.dim,
          iconColor: Hud.cyan,
          title:
              Text('ADVANCED', style: Hud.label.copyWith(letterSpacing: 1.4)),
          children: [
            _field('Temperature', temperature, hint: '0.2'),
            _field('Time limit (seconds)', timeout,
                hint: '60',
                help:
                    'How long to wait for an answer. Slow servers need longer; a short limit lets the backup provider take over sooner.'),
            _field('Extra headers (JSON)', headers,
                lines: 3, hint: '{"X-Org": "my-team"}'),
            if (provider == 'custom-http') ...[
              _field('Request template (JSON)', requestTemplate,
                  lines: 4,
                  hint: '{"prompt": "{{prompt}}", "model": "{{model}}"}',
                  help:
                      'Placeholders: {{prompt}}, {{messages}}, {{model}}, {{system}}.'),
              _field('Response path', responsePath,
                  hint: 'choices.0.message.content',
                  help: 'Where the reply text is in the response JSON.'),
            ],
          ],
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: switchAfterSave,
          onChanged: (v) => setState(() => switchAfterSave = v ?? false),
          activeColor: Hud.cyan,
          controlAffinity: ListTileControlAffinity.leading,
          title: const Text('Switch Jarvis to this provider after saving',
              style: TextStyle(color: Hud.text, fontSize: 13)),
        ),
        if (message != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(message!,
                style: TextStyle(
                    color: messageOk ? Hud.green : Hud.red, fontSize: 12.5)),
          ),
        Wrap(spacing: 8, runSpacing: 8, children: [
          HudButton(
              label: 'Test',
              icon: Icons.network_check,
              onPressed: busy ? null : _test),
          HudButton(
              label: editing ? 'Save changes' : 'Save',
              icon: Icons.save_outlined,
              color: Hud.green,
              onPressed: busy ? null : _save),
          HudButton(
              label: 'Cancel', icon: Icons.close, onPressed: widget.onCancel),
        ]),
      ]),
    );
  }
}
