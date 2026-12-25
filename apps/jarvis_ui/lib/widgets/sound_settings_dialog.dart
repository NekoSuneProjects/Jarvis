import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// Start-up music, the spoken greeting, and Jarvis's interface sound effects.
Future<void> showSoundSettings(BuildContext context, JarvisStore store) async {
  await store.sounds.load();
  if (!context.mounted) return;
  await showDialog<void>(
      context: context, builder: (_) => _SoundSettings(store: store));
}

class _SoundSettings extends StatefulWidget {
  const _SoundSettings({required this.store});

  final JarvisStore store;

  @override
  State<_SoundSettings> createState() => _SoundSettingsState();
}

class _SoundSettingsState extends State<_SoundSettings> {
  late final Map<String, dynamic> c =
      Map<String, dynamic>.from(widget.store.sounds.config ?? {});
  late final path = TextEditingController(text: '${c['chosen'] ?? ''}');
  late final address = TextEditingController(text: '${c['address'] ?? 'sir'}');
  late final start = TextEditingController(text: '${c['start'] ?? 0}');
  late final welcome = TextEditingController(text: '${c['welcome'] ?? ''}');
  late final afternoon =
      TextEditingController(text: '${c['afternoon'] ?? ''}');
  late final night = TextEditingController(text: '${c['night'] ?? ''}');
  late final topic =
      TextEditingController(text: '${morning['topic'] ?? 'technology'}');
  String? error;

  Map<String, dynamic> get fx =>
      (c['fx'] as Map?)?.cast<String, dynamic>() ?? {};
  Map<String, dynamic> get morning =>
      (c['morning'] as Map?)?.cast<String, dynamic>() ?? {};

  Future<void> _save(Map<String, dynamic> body) async {
    try {
      final result =
          await widget.store.client.postJson('/api/v1/startup', body);
      widget.store.sounds.config = result;
      setState(() {
        c
          ..clear()
          ..addAll(result);
        error = null;
      });
    } catch (e) {
      setState(() => error = '$e');
    }
  }

  @override
  void dispose() {
    path.dispose();
    address.dispose();
    start.dispose();
    welcome.dispose();
    afternoon.dispose();
    night.dispose();
    topic.dispose();
    super.dispose();
  }

  /// One editable greeting, saved under [key].
  Widget _line(String label, TextEditingController controller, String key) =>
      Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: Hud.label),
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
              child: TextField(
                controller: controller,
                minLines: 2,
                maxLines: 4,
                style: const TextStyle(color: Hud.text, fontSize: 12),
                decoration: const InputDecoration(isDense: true),
              ),
            ),
            const SizedBox(width: 6),
            HudButton(
                label: 'Save',
                dense: true,
                onPressed: () => _save({key: controller.text})),
          ]),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final sound = c['sound'] as Map?;
    return AlertDialog(
      backgroundColor: Hud.panel,
      title: const Text('Sounds', style: TextStyle(color: Hud.text)),
      content: SizedBox(
        width: 560,
        child: SingleChildScrollView(
          child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('START-UP', style: Hud.label.copyWith(letterSpacing: 1.4)),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: c['enabled'] != false,
                  title: const Text(
                      'Play music and greeting when Jarvis starts',
                      style: TextStyle(color: Hud.text, fontSize: 13)),
                  onChanged: (v) => _save({'enabled': v}),
                ),
                Text('Music: a file on this PC, or a link (Nextcloud share link, Dropbox or a direct MP3 link)',
                    style: Hud.label),
                Row(children: [
                  Expanded(
                    child: TextField(
                      controller: path,
                      style: const TextStyle(color: Hud.text, fontSize: 12),
                      decoration: InputDecoration(
                          isDense: true,
                          hintText:
                              r'C:\Users\you\Music\intro.mp3, or https://cloud.example.com/s/AbCd123'),
                      onSubmitted: (v) =>
                          _save({'sound': v.trim().isEmpty ? null : v.trim()}),
                    ),
                  ),
                  const SizedBox(width: 6),
                  HudButton(
                      label: 'Save',
                      dense: true,
                      onPressed: () => _save({
                            'sound': path.text.trim().isEmpty
                                ? null
                                : path.text.trim()
                          })),
                ]),
                const SizedBox(height: 4),
                Text(
                    sound != null
                        ? 'Playing: ${sound['name']}'
                        : 'No music: only the greeting is spoken. Or put startup.mp3 in ${c['folder'] ?? 'data/sounds'}.',
                    style: TextStyle(
                        color: sound != null ? Hud.green : Hud.dim,
                        fontSize: 11)),
                const SizedBox(height: 10),
                Row(children: [
                  SizedBox(
                      width: 150,
                      child: Text('Music level under the voice',
                          style: Hud.label)),
                  Expanded(
                    child: Slider(
                      value: ((c['volume'] as num?) ?? 0.35).toDouble(),
                      divisions: 20,
                      label:
                          '${(((c['volume'] as num?) ?? 0.35) * 100).round()}%',
                      onChanged: (v) => setState(() => c['volume'] = v),
                      onChangeEnd: (v) => _save({'volume': v}),
                    ),
                  ),
                ]),
                Row(children: [
                  SizedBox(
                      width: 150,
                      child: Text('Start the song at (seconds)',
                          style: Hud.label)),
                  SizedBox(
                    width: 80,
                    child: TextField(
                      controller: start,
                      keyboardType: TextInputType.number,
                      style: const TextStyle(color: Hud.text, fontSize: 12),
                      decoration: const InputDecoration(isDense: true),
                      onSubmitted: (v) =>
                          _save({'start': double.tryParse(v) ?? 0}),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                      child: Text('Press Enter to save',
                          style: Hud.label.copyWith(fontSize: 11))),
                ]),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: c['speak'] != false,
                  title: const Text('Speak the greeting over the music',
                      style: TextStyle(color: Hud.text, fontSize: 13)),
                  onChanged: (v) => _save({'speak': v}),
                ),
                Row(children: [
                  SizedBox(
                      width: 150, child: Text('Call me', style: Hud.label)),
                  SizedBox(
                    width: 160,
                    child: TextField(
                      controller: address,
                      style: const TextStyle(color: Hud.text, fontSize: 12),
                      decoration:
                          const InputDecoration(isDense: true, hintText: 'sir'),
                      onSubmitted: (v) => _save({'address': v.trim()}),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                      child: Text(
                          '"Welcome home, ${address.text.trim().isEmpty ? 'sir' : address.text.trim()}." Press Enter to save.',
                          style: Hud.label.copyWith(fontSize: 11))),
                ]),
                const SizedBox(height: 10),
                _line('Welcome line, 6pm to 10pm and mornings ({address} is your name)',
                    welcome, 'welcome'),
                _line('Afternoon line, 12pm to 6pm', afternoon, 'afternoon'),
                _line('Late-night line, 10pm to 5am', night, 'night'),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: morning['enabled'] != false,
                  title: const Text('Morning briefing',
                      style: TextStyle(color: Hud.text, fontSize: 13)),
                  subtitle: Text(
                      'The first start each morning (${morning['from'] ?? 5}:00 to ${morning['to'] ?? 12}:00) says "Good morning", reads the top headlines, the weather for your home town and the time, over the same music.',
                      style: Hud.label.copyWith(fontSize: 11)),
                  onChanged: (v) => _save({'morning': v}),
                ),
                Row(children: [
                  SizedBox(
                      width: 150,
                      child: Text('Headlines topic', style: Hud.label)),
                  SizedBox(
                    width: 160,
                    child: TextField(
                      controller: topic,
                      style: const TextStyle(color: Hud.text, fontSize: 12),
                      decoration: const InputDecoration(
                          isDense: true, hintText: 'technology'),
                      onSubmitted: (v) => _save({'morningTopic': v.trim()}),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                      child: Text(
                          'technology, general, world, business, science, sports, gaming...',
                          style: Hud.label.copyWith(fontSize: 11))),
                ]),
                const SizedBox(height: 16),
                Text('SOUND EFFECTS',
                    style: Hud.label.copyWith(letterSpacing: 1.4)),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: fx['enabled'] != false,
                  title: const Text(
                      'Boot, chime, pop-up, listening and click sounds',
                      style: TextStyle(color: Hud.text, fontSize: 13)),
                  subtitle: Text(
                      'Play on top of music. Replace one with your own file named boot, blip, online, notify, listen, error or click (.mp3/.wav/.ogg) in ${c['folder'] ?? 'data/sounds'}.',
                      style: Hud.label.copyWith(fontSize: 11)),
                  onChanged: (v) => _save({'fxEnabled': v}),
                ),
                Row(children: [
                  SizedBox(
                      width: 150,
                      child: Text('Effects volume', style: Hud.label)),
                  Expanded(
                    child: Slider(
                      value: ((fx['volume'] as num?) ?? 0.5).toDouble(),
                      divisions: 20,
                      label:
                          '${(((fx['volume'] as num?) ?? 0.5) * 100).round()}%',
                      onChanged: (v) => setState(() => fx['volume'] = v),
                      onChangeEnd: (v) async {
                        await _save({'fxVolume': v});
                        widget.store.sounds.play('notify');
                      },
                    ),
                  ),
                ]),
                if (error != null)
                  Text(error!,
                      style: const TextStyle(color: Hud.red, fontSize: 12)),
              ]),
        ),
      ),
      actions: [
        TextButton(
            onPressed: () => widget.store.sounds.play('online'),
            child: const Text('Test effect')),
        TextButton(
            onPressed: () =>
                widget.store.sounds.startup(force: true, kind: 'welcome'),
            child: const Text('Test welcome')),
        TextButton(
            onPressed: () =>
                widget.store.sounds.startup(force: true, kind: 'afternoon'),
            child: const Text('Test afternoon')),
        TextButton(
            onPressed: () =>
                widget.store.sounds.startup(force: true, kind: 'night'),
            child: const Text('Test late night')),
        TextButton(
            onPressed: () =>
                widget.store.sounds.startup(force: true, kind: 'morning'),
            child: const Text('Test morning')),
        TextButton(
            onPressed: () => widget.store.sounds.stopStartup(),
            child: const Text('Stop')),
        TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close')),
      ],
    );
  }
}
