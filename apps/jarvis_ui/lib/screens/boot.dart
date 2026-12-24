import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// The start-up intro: an animated reactor and a boot log while the app connects
/// to the Core. It ends by itself once the Core answers; Skip (or Esc) ends it at
/// once, and if the Core never answers the app can still be opened.
class BootGate extends StatefulWidget {
  const BootGate({super.key, required this.store, required this.child});

  final JarvisStore store;
  final Widget child;

  @override
  State<BootGate> createState() => _BootGateState();
}

class _BootGateState extends State<BootGate> {
  bool done = false;

  @override
  Widget build(BuildContext context) {
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 700),
      switchInCurve: Curves.easeOut,
      child: done
          ? KeyedSubtree(key: const ValueKey('app'), child: widget.child)
          : BootScreen(
              key: const ValueKey('boot'),
              store: widget.store,
              onDone: () => setState(() => done = true)),
    );
  }
}

class BootScreen extends StatefulWidget {
  const BootScreen({super.key, required this.store, required this.onDone});

  final JarvisStore store;
  final VoidCallback onDone;

  @override
  State<BootScreen> createState() => _BootScreenState();
}

class _BootLine {
  _BootLine(this.text, {this.ok = true});
  String text;
  bool ok;
}

class _BootScreenState extends State<BootScreen>
    with SingleTickerProviderStateMixin {
  late final AnimationController spin =
      AnimationController(vsync: this, duration: const Duration(seconds: 6))
        ..repeat();
  final lines = <_BootLine>[];
  final started = DateTime.now();
  final focus = FocusNode();
  Timer? poll;
  double progress = 0;
  bool connected = false;
  bool stuck = false;
  bool finished = false;

  static const minimum = Duration(milliseconds: 2800);
  static const patience = Duration(seconds: 25);

  @override
  void initState() {
    super.initState();
    _run();
  }

  @override
  void dispose() {
    poll?.cancel();
    spin.dispose();
    focus.dispose();
    super.dispose();
  }

  Future<void> _say(String text, double to, {bool ok = true}) async {
    if (!mounted || finished) return;
    widget.store.sounds.play(ok ? 'blip' : 'error', gain: ok ? 0.6 : 0.8);
    setState(() {
      lines.add(_BootLine(text, ok: ok));
      progress = to;
    });
    await Future<void>.delayed(const Duration(milliseconds: 320));
  }

  Future<void> _run() async {
    widget.store.sounds.play('boot');
    await _say('Initialising interface', 0.12);
    await _say('Loading HUD systems', 0.24);
    await _say(
        'Connecting to the Core at ${widget.store.client.baseUrl}', 0.36);
    _waitForCore();
  }

  void _waitForCore() {
    poll?.cancel();
    stuck = false;
    poll = Timer.periodic(const Duration(milliseconds: 600), (_) async {
      if (connected || finished) return;
      try {
        final health = await widget.store.client.health();
        if (health['ok'] == true && !connected) {
          connected = true;
          poll?.cancel();
          await _online(health);
        }
      } catch (_) {
        if (!stuck &&
            DateTime.now().difference(started) > patience &&
            mounted) {
          setState(() {
            stuck = true;
            lines.add(_BootLine('The Core is not answering yet', ok: false));
          });
        }
      }
    });
  }

  Future<void> _online(Map<String, dynamic> health) async {
    final ai = health['ai'] as Map<String, dynamic>?;
    await _say('Core online', 0.55);
    if (ai != null) {
      final model = ai['model'] == null ? '' : ' · ${ai['model']}';
      await _say(
          ai['ok'] == false
              ? 'AI provider ${ai['provider']}$model not reachable'
              : 'AI provider ${ai['provider']}$model',
          0.72,
          ok: ai['ok'] != false);
    }
    await _say('Voice and integrations', 0.86);
    await widget.store.sounds.load();
    widget.store.sounds.play('online');
    await _say('All systems online', 1);
    final wait = minimum - DateTime.now().difference(started);
    if (wait > Duration.zero) await Future<void>.delayed(wait);
    await Future<void>.delayed(const Duration(milliseconds: 450));
    _finish();
  }

  void _finish() {
    if (finished || !mounted) return;
    finished = true;
    poll?.cancel();
    widget.onDone();
  }

  @override
  Widget build(BuildContext context) {
    return KeyboardListener(
      focusNode: focus,
      autofocus: true,
      onKeyEvent: (event) {
        if (event is KeyDownEvent &&
            (event.logicalKey == LogicalKeyboardKey.escape ||
                event.logicalKey == LogicalKeyboardKey.space ||
                event.logicalKey == LogicalKeyboardKey.enter)) {
          _finish();
        }
      },
      child: Scaffold(
        backgroundColor: Hud.bgDeep,
        body: HudBackground(
          child: Stack(children: [
            Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                SizedBox(
                  width: 260,
                  height: 260,
                  child: AnimatedBuilder(
                    animation: spin,
                    builder: (context, _) => CustomPaint(
                      painter: _ReactorPainter(spin.value, progress),
                      child: Center(
                        child: Text('J',
                            style: TextStyle(
                                color: Hud.cyanBright,
                                fontSize: 84,
                                fontWeight: FontWeight.w800,
                                shadows: Hud.glow(Hud.cyan, 18))),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 28),
                Text('J.A.R.V.I.S.',
                    style: TextStyle(
                        color: Hud.cyanBright,
                        fontSize: 30,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 10,
                        shadows: Hud.glow(Hud.cyan, 10))),
                const SizedBox(height: 6),
                Text('NEKOSUNE AI ASSISTANT',
                    style: Hud.label.copyWith(letterSpacing: 4)),
                const SizedBox(height: 24),
                SizedBox(
                  width: 420,
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        TweenAnimationBuilder<double>(
                          tween: Tween(end: progress),
                          duration: const Duration(milliseconds: 300),
                          builder: (context, value, _) =>
                              LinearProgressIndicator(
                            value: value,
                            minHeight: 3,
                            color: Hud.cyan,
                            backgroundColor: Hud.panelHi,
                          ),
                        ),
                        const SizedBox(height: 12),
                        for (final line in lines.length > 7
                            ? lines.sublist(lines.length - 7)
                            : lines)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 3),
                            child: Row(children: [
                              Text(line.ok ? '›' : '!',
                                  style: TextStyle(
                                      color: line.ok ? Hud.cyan : Hud.amber,
                                      fontFamily: 'monospace')),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(line.text,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                        color: line.ok ? Hud.text : Hud.amber,
                                        fontSize: 12,
                                        fontFamily: 'monospace')),
                              ),
                            ]),
                          ),
                        if (stuck) ...[
                          const SizedBox(height: 10),
                          Text(
                              'It may still be starting. If it does not, check that the Core is running and the address in Settings is right.',
                              style: Hud.label),
                          const SizedBox(height: 10),
                          Wrap(spacing: 8, children: [
                            HudButton(
                                label: 'Open Jarvis anyway',
                                icon: Icons.arrow_forward,
                                dense: true,
                                onPressed: _finish),
                            HudButton(
                                label: 'Keep waiting',
                                icon: Icons.refresh,
                                dense: true,
                                onPressed: () => setState(_waitForCore)),
                          ]),
                        ],
                      ]),
                ),
              ]),
            ),
            Positioned(
              right: 20,
              bottom: 16,
              child: TextButton(
                onPressed: _finish,
                child: Text('Skip intro', style: Hud.label),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Counter-rotating HUD rings, tick marks and a progress arc.
class _ReactorPainter extends CustomPainter {
  _ReactorPainter(this.t, this.progress);

  final double t;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.shortestSide / 2;
    Paint stroke(double width, Color color, [double blur = 0]) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..strokeCap = StrokeCap.round
      ..color = color
      ..maskFilter = blur > 0 ? MaskFilter.blur(BlurStyle.normal, blur) : null;

    // Soft core glow.
    canvas.drawCircle(
        c,
        r * .42,
        Paint()
          ..shader = RadialGradient(colors: [
            Hud.cyan.withValues(alpha: .35),
            Hud.cyan.withValues(alpha: 0)
          ]).createShader(Rect.fromCircle(center: c, radius: r * .42)));

    // Outer ticks, turning slowly.
    for (var i = 0; i < 72; i++) {
      final a = i / 72 * 2 * math.pi + t * 2 * math.pi * .25;
      final long = i % 6 == 0;
      final p1 = c + Offset(math.cos(a), math.sin(a)) * (r * .97);
      final p2 =
          c + Offset(math.cos(a), math.sin(a)) * (r * (long ? .88 : .92));
      canvas.drawLine(p1, p2,
          stroke(long ? 2 : 1, Hud.cyan.withValues(alpha: long ? .8 : .35)));
    }

    // Progress arc.
    final progressRect = Rect.fromCircle(center: c, radius: r * .82);
    canvas.drawArc(progressRect, 0, 2 * math.pi, false, stroke(3, Hud.panelHi));
    canvas.drawArc(progressRect, -math.pi / 2, 2 * math.pi * progress, false,
        stroke(3, Hud.cyan, 3));
    canvas.drawArc(progressRect, -math.pi / 2, 2 * math.pi * progress, false,
        stroke(2, Hud.cyanBright));

    // Two counter-rotating segmented rings.
    void segments(double radius, int count, double sweep, double angle,
        double width, double alpha) {
      final rect = Rect.fromCircle(center: c, radius: radius);
      for (var i = 0; i < count; i++) {
        final start = angle + i * 2 * math.pi / count;
        canvas.drawArc(rect, start, sweep, false,
            stroke(width, Hud.cyan.withValues(alpha: alpha), 2));
        canvas.drawArc(rect, start, sweep, false,
            stroke(width * .5, Hud.cyanBright.withValues(alpha: alpha)));
      }
    }

    segments(r * .7, 3, 1.4, t * 2 * math.pi, 6, .9);
    segments(r * .58, 5, .7, -t * 2 * math.pi * 1.6, 3, .7);
    canvas.drawCircle(c, r * .46, stroke(1.5, Hud.cyan.withValues(alpha: .6)));
  }

  @override
  bool shouldRepaint(_ReactorPainter old) =>
      old.t != t || old.progress != progress;
}
