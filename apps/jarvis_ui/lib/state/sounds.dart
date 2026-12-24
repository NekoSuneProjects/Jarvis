import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart';

import '../api/jarvis_client.dart';

/// Jarvis's interface sounds and the start-up music and greeting.
///
/// Effects (boot, blip, online, notify, listen, error, click) ship with the app in
/// assets/sounds; a file of the same name in the Core's data/sounds folder replaces
/// one. Effects play on their own players, so they sit on top of any music.
///
/// The start-up music is the owner's own file, chosen in Settings. It fades in to
/// a background level, the greeting is spoken over it at full volume, and once the
/// greeting has finished the music fades out and stops.
class JarvisSounds {
  JarvisSounds(this.client);

  final JarvisClient client;

  /// The Core's /api/v1/startup answer: sound, speak, volume, address, fx.
  Map<String, dynamic>? config;
  final _custom = <String, String>{};
  final _pool = List.generate(4, (_) => AudioPlayer());
  int _next = 0;
  AudioPlayer? _music;
  AudioPlayer? _speech;
  Timer? _fade;
  bool _startupPlayed = false;

  static const effects = [
    'boot',
    'blip',
    'online',
    'notify',
    'listen',
    'error',
    'click'
  ];

  Map<String, dynamic> get _fx =>
      (config?['fx'] as Map?)?.cast<String, dynamic>() ?? const {};
  bool get effectsOn => _fx['enabled'] != false;
  double get effectsVolume => ((_fx['volume'] as num?) ?? 0.5).toDouble();

  /// Background level of the start-up music under the greeting.
  double get musicVolume => ((config?['volume'] as num?) ?? 0.35).toDouble();

  Future<Directory> _folder() async {
    final folder = Directory(
        '${Directory.systemTemp.path}${Platform.pathSeparator}jarvis-sounds');
    if (!await folder.exists()) await folder.create(recursive: true);
    return folder;
  }

  Future<String> _save(String name, Uint8List bytes, String type) async {
    final ext = type.contains('mpeg')
        ? 'mp3'
        : type.contains('ogg')
            ? 'ogg'
            : type.contains('mp4')
                ? 'm4a'
                : type.contains('flac')
                    ? 'flac'
                    : 'wav';
    final file =
        File('${(await _folder()).path}${Platform.pathSeparator}$name.$ext');
    await file.writeAsBytes(bytes, flush: true);
    return file.path;
  }

  /// Reads the settings and fetches any replaced effects. Safe to call again.
  Future<void> load() async {
    try {
      config = await client.getJson('/api/v1/startup');
      _custom.clear();
      for (final name in (_fx['custom'] as List?) ?? const []) {
        final audio = await client.getBytes('/api/v1/sounds/$name');
        if (audio != null) {
          _custom['$name'] = await _save('fx-$name', audio.$1, audio.$2);
        }
      }
    } catch (_) {
      // The Core is not up yet: the built-in effects and defaults still work.
    }
  }

  /// Plays an interface effect on top of whatever else is playing.
  Future<void> play(String name, {double gain = 1}) async {
    if (!effectsOn || !effects.contains(name)) return;
    final player = _pool[_next];
    _next = (_next + 1) % _pool.length;
    try {
      await player.stop();
      final custom = _custom[name];
      await player.play(
          custom != null
              ? DeviceFileSource(custom)
              : AssetSource('sounds/$name.wav'),
          volume: (effectsVolume * gain).clamp(0, 1).toDouble());
    } catch (_) {
      // No audio device: stay silent.
    }
  }

  /// Ramps the music player's volume to [to] over [duration].
  Future<void> _fadeTo(double to, Duration duration) {
    final music = _music;
    if (music == null) return Future.value();
    _fade?.cancel();
    final done = Completer<void>();
    final from = music.volume;
    const step = Duration(milliseconds: 50);
    final steps =
        (duration.inMilliseconds / step.inMilliseconds).ceil().clamp(1, 1000);
    var i = 0;
    _fade = Timer.periodic(step, (timer) {
      i++;
      final v = from + (to - from) * (i / steps);
      music.setVolume(v.clamp(0, 1).toDouble());
      if (i >= steps) {
        timer.cancel();
        if (!done.isCompleted) done.complete();
      }
    });
    return done.future;
  }

  /// Start-up: music fades in, [greeting] is spoken over it, then the music fades out.
  /// Runs once per app start; [force] runs it again (the Test button).
  /// [kind] forces 'welcome' or 'morning' (for testing); [force] plays again
  /// and previews, so a test does not use up today's morning briefing.
  /// [onText] gets the greeting as soon as it is known, for the pop-up.
  Future<void> startup(
      {bool force = false,
      String? kind,
      void Function(String text)? onText}) async {
    if (_startupPlayed && !force) return;
    _startupPlayed = true;
    await load();
    final address = '${config?['address'] ?? 'sir'}'.trim();
    final fallback = 'Welcome home${address.isEmpty ? '' : ', $address'}.';
    final query = [if (kind != null) 'kind=$kind', if (force) 'preview=1'];
    // A morning briefing fetches headlines and weather first, so the music
    // starts while the Core puts it together.
    var repeats = false;
    final textFuture = client
        .getJson('/api/v1/startup/greeting'
            '${query.isEmpty ? '' : '?${query.join('&')}'}')
        .then((r) {
          // The welcome line repeats, so its spoken audio can be kept.
          repeats = r['kind'] == 'welcome';
          return '${r['text'] ?? ''}'.trim();
        })
        .then((t) => t.isEmpty ? fallback : t)
        .catchError((_) => fallback);
    if (config?['enabled'] == false && !force) {
      onText?.call(await textFuture);
      return;
    }
    await stopStartup();

    final hasMusic = config?['sound'] != null;
    final speak = config?['speak'] != false;
    final speechAudio = textFuture.then((text) {
      onText?.call(text);
      return speak
          ? client.speechAudio(text, cache: repeats).catchError((_) => null)
          : Future<(Uint8List, String)?>.value(null);
    });

    _log('start ${kind ?? 'auto'} music=$hasMusic speak=$speak');
    if (hasMusic) {
      try {
        // The Core usually runs on this PC: play the owner's file where it is,
        // else download it (a remote Core).
        final local = '${(config?['sound'] as Map?)?['path'] ?? ''}';
        String? path;
        if (local.isNotEmpty && await File(local).exists()) {
          path = local;
        } else {
          final audio = await client.getBytes('/api/v1/startup/sound');
          if (audio != null) path = await _save('startup', audio.$1, audio.$2);
        }
        if (path != null) {
          final music = _music = AudioPlayer();
          await music.setVolume(0);
          await music.play(DeviceFileSource(path), volume: 0);
          final start = ((config?['start'] as num?) ?? 0).toDouble();
          if (start > 0) {
            await music.seek(Duration(milliseconds: (start * 1000).round()));
          }
          unawaited(_fadeTo(musicVolume, const Duration(milliseconds: 1800)));
          _log('music playing');
        }
      } catch (e) {
        _log('music failed: $e');
        _music = null;
      }
    }

    var spoke = false;
    final speech = await speechAudio;
    if (speech != null) {
      try {
        final path = await _save('greeting', speech.$1, speech.$2);
        // Its real length, so the music never fades over an unfinished sentence
        // even if the player reports "complete" early.
        final length = _wavLength(speech.$1);
        final player = _speech = AudioPlayer();
        final finished = player.onPlayerComplete.first;
        final started = DateTime.now();
        await player.play(DeviceFileSource(path), volume: 1);
        spoke = true;
        _log('speech playing, ${length?.inMilliseconds ?? '?'} ms');
        // A morning briefing can run for most of a minute.
        await Future.any<void>([
          finished.then((_) {}),
          Future.delayed(const Duration(minutes: 3))
        ]);
        final elapsed = DateTime.now().difference(started);
        _log('speech complete event after ${elapsed.inMilliseconds} ms');
        if (length != null && elapsed < length) {
          await Future<void>.delayed(length - elapsed);
        }
      } catch (e) {
        _log('speech failed: $e');
      }
    }

    if (_music != null) {
      // Let the music breathe after the greeting, then fade it out.
      await Future<void>.delayed(Duration(milliseconds: spoke ? 1200 : 8000));
      await _fadeTo(0, const Duration(milliseconds: 3000));
      await stopStartup();
    }
    _log('done');
  }

  /// A WAV file's playing time from its header; null for other formats.
  static Duration? _wavLength(Uint8List bytes) {
    if (bytes.length < 44 ||
        String.fromCharCodes(bytes.sublist(0, 4)) != 'RIFF') {
      return null;
    }
    final data = ByteData.sublistView(bytes);
    var byteRate = 0;
    var i = 12;
    while (i + 8 <= bytes.length) {
      final id = String.fromCharCodes(bytes.sublist(i, i + 4));
      final size = data.getUint32(i + 4, Endian.little);
      if (id == 'fmt ' && i + 20 <= bytes.length) {
        byteRate = data.getUint32(i + 16, Endian.little);
      }
      if (id == 'data') {
        if (byteRate == 0) return null;
        final real = bytes.length - i - 8;
        final n = size == 0 || size > real ? real : size;
        return Duration(milliseconds: (n * 1000 / byteRate).round());
      }
      i += 8 + size + (size.isOdd ? 1 : 0);
    }
    return null;
  }

  /// A short record of the last start-up, in the temp jarvis-sounds folder.
  final _trace = StringBuffer();
  final _t0 = DateTime.now();
  void _log(String line) {
    _trace.writeln(
        '${DateTime.now().difference(_t0).inMilliseconds.toString().padLeft(6)} $line');
    _folder()
        .then((f) => File('${f.path}${Platform.pathSeparator}startup-log.txt')
            .writeAsString(_trace.toString()))
        .catchError((_) => File(''));
  }

  /// Stops the start-up music and greeting now.
  Future<void> stopStartup() async {
    _fade?.cancel();
    final music = _music;
    final speech = _speech;
    _music = null;
    _speech = null;
    try {
      await music?.stop();
      await music?.dispose();
      await speech?.stop();
      await speech?.dispose();
    } catch (_) {}
  }

  Future<void> dispose() async {
    await stopStartup();
    for (final player in _pool) {
      await player.dispose();
    }
  }
}
