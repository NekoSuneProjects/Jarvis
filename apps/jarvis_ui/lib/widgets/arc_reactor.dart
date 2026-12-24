import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/hud.dart';

enum JarvisState { idle, listening, thinking, speaking, error }

extension JarvisStateLook on JarvisState {
  Color get color {
    switch (this) {
      case JarvisState.idle:
        return Hud.cyan;
      case JarvisState.listening:
        return const Color(0xFF3DFFD0);
      case JarvisState.thinking:
        return const Color(0xFF5B8CFF);
      case JarvisState.speaking:
        return Hud.cyanBright;
      case JarvisState.error:
        return Hud.red;
    }
  }

  /// How fast the rings turn and the waveform moves.
  double get energy {
    switch (this) {
      case JarvisState.idle:
        return .35;
      case JarvisState.listening:
        return .8;
      case JarvisState.thinking:
        return 1.4;
      case JarvisState.speaking:
        return 1;
      case JarvisState.error:
        return .2;
    }
  }

  String get label {
    switch (this) {
      case JarvisState.idle:
        return 'Standing by';
      case JarvisState.listening:
        return 'Listening...';
      case JarvisState.thinking:
        return 'Thinking...';
      case JarvisState.speaking:
        return 'Speaking...';
      case JarvisState.error:
        return 'Fault detected';
    }
  }
}

/// The holographic Jarvis core: turning rings over a projector base.
class ArcReactor extends StatefulWidget {
  const ArcReactor({
    super.key,
    required this.state,
    String? version,
    this.onTap,
  }) : _version = version;

  /// The running Jarvis version (from the Core's /health), shown under the name.
  static String current = '';

  final JarvisState state;
  final String? _version;
  String get version =>
      _version ?? (current.isEmpty ? '' : 'v$current');
  final VoidCallback? onTap;

  @override
  State<ArcReactor> createState() => _ArcReactorState();
}

class _ArcReactorState extends State<ArcReactor>
    with SingleTickerProviderStateMixin {
  late final AnimationController controller =
      AnimationController(vsync: this, duration: const Duration(seconds: 60))
        ..repeat();
  double spin = 0;
  double lastTick = 0;

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MouseRegion(
      cursor:
          widget.onTap == null ? MouseCursor.defer : SystemMouseCursors.click,
      child: GestureDetector(
        onTap: widget.onTap,
        child: AnimatedBuilder(
          animation: controller,
          builder: (context, _) {
            // Integrate the speed so changing state never makes the rings jump.
            final t = controller.value * 60;
            var delta = t - lastTick;
            if (delta < 0) delta += 60;
            lastTick = t;
            spin += delta * widget.state.energy;
            return CustomPaint(
              painter: _ReactorPainter(
                color: widget.state.color,
                spin: spin,
                time: t,
                energy: widget.state.energy,
              ),
              child: widget.version.isEmpty
                  ? const SizedBox.expand()
                  : Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const SizedBox(height: 0),
                          LayoutBuilder(builder: (context, constraints) {
                            final size = math.min(constraints.maxWidth, 400.0);
                            return Text(
                              'JARVIS',
                              style: TextStyle(
                                fontSize: math.max(22, size * .11),
                                fontWeight: FontWeight.w800,
                                letterSpacing: 3,
                                color: Colors.white,
                                shadows: Hud.glow(widget.state.color, 18),
                              ),
                            );
                          }),
                          Text(
                            widget.version,
                            style: TextStyle(
                              color: Hud.text.withValues(alpha: .8),
                              fontSize: 12,
                              letterSpacing: 1.5,
                            ),
                          ),
                          const SizedBox(height: 40),
                        ],
                      ),
                    ),
            );
          },
        ),
      ),
    );
  }
}

class _ReactorPainter extends CustomPainter {
  _ReactorPainter({
    required this.color,
    required this.spin,
    required this.time,
    required this.energy,
  });

  final Color color;
  final double spin;
  final double time;
  final double energy;

  @override
  void paint(Canvas canvas, Size size) {
    final radius = math.min(size.width, size.height * 1.05) * .4;
    final center = Offset(size.width / 2, size.height * .45);
    final pulse = .5 + .5 * math.sin(time * 2.2 * (0.6 + energy));

    _base(canvas, size, center, radius);

    // Glow behind the core.
    canvas.drawCircle(
      center,
      radius * 1.05,
      Paint()
        ..shader = RadialGradient(colors: [
          color.withValues(alpha: .28 + pulse * .1),
          color.withValues(alpha: .08),
          Colors.transparent,
        ], stops: const [
          0,
          .55,
          1
        ]).createShader(Rect.fromCircle(center: center, radius: radius * 1.05)),
    );

    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;

    // Outer tick ring.
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(spin * .05);
    for (var i = 0; i < 120; i++) {
      final angle = i / 120 * math.pi * 2;
      final long = i % 10 == 0;
      final inner = radius * (long ? .93 : .96);
      canvas.drawLine(
        Offset(math.cos(angle) * inner, math.sin(angle) * inner),
        Offset(math.cos(angle) * radius, math.sin(angle) * radius),
        Paint()
          ..strokeWidth = long ? 2 : 1
          ..color = color.withValues(alpha: long ? .8 : .35),
      );
    }
    canvas.restore();

    // Segmented ring turning the other way.
    _segments(
        canvas,
        center,
        radius * .86,
        12,
        .18,
        -spin * .12,
        stroke
          ..strokeWidth = 5
          ..color = color.withValues(alpha: .55));
    // Bright sweeping arcs.
    _arc(
        canvas,
        center,
        radius * .78,
        spin * .3,
        1.4,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3
          ..strokeCap = StrokeCap.round
          ..color = color
          ..maskFilter = const MaskFilter.blur(BlurStyle.solid, 3));
    _arc(
        canvas,
        center,
        radius * .78,
        spin * .3 + math.pi,
        .7,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3
          ..strokeCap = StrokeCap.round
          ..color = color.withValues(alpha: .7));
    // Dashed ring.
    _segments(
        canvas,
        center,
        radius * .7,
        48,
        .5,
        spin * .08,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..color = color.withValues(alpha: .4));
    // Thick inner band.
    _segments(
        canvas,
        center,
        radius * .61,
        3,
        .25,
        -spin * .2,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 9
          ..color = color.withValues(alpha: .3 + pulse * .2));
    // Inner core rings.
    canvas.drawCircle(
        center,
        radius * .52,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..color = color.withValues(alpha: .9)
          ..maskFilter = const MaskFilter.blur(BlurStyle.solid, 4));
    canvas.drawCircle(
        center,
        radius * .5,
        Paint()
          ..shader = RadialGradient(colors: [
            color.withValues(alpha: .25 + pulse * .15),
            const Color(0xFF041327).withValues(alpha: .9),
          ]).createShader(
              Rect.fromCircle(center: center, radius: radius * .5)));
    _arc(
        canvas,
        center,
        radius * .45,
        -spin * .5,
        2.2,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.2
          ..color = color.withValues(alpha: .6));

    // Radar sweep.
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(spin * .4);
    canvas.drawArc(
      Rect.fromCircle(center: Offset.zero, radius: radius * .7),
      0,
      .5,
      true,
      Paint()
        ..shader = SweepGradient(
          startAngle: 0,
          endAngle: .5,
          colors: [Colors.transparent, color.withValues(alpha: .18)],
        ).createShader(
            Rect.fromCircle(center: Offset.zero, radius: radius * .7)),
    );
    canvas.restore();
  }

  /// The holographic projector the core floats above.
  void _base(Canvas canvas, Size size, Offset center, double radius) {
    final baseCenter = Offset(center.dx, center.dy + radius * 1.12);
    // Beam of light from the base up to the core.
    final beam = Path()
      ..moveTo(baseCenter.dx - radius * .75, baseCenter.dy)
      ..lineTo(center.dx - radius * .35, center.dy)
      ..lineTo(center.dx + radius * .35, center.dy)
      ..lineTo(baseCenter.dx + radius * .75, baseCenter.dy)
      ..close();
    canvas.drawPath(
      beam,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.bottomCenter,
          end: Alignment.topCenter,
          colors: [color.withValues(alpha: .28), Colors.transparent],
        ).createShader(beam.getBounds()),
    );
    for (var i = 0; i < 4; i++) {
      final w = radius * (1.9 - i * .32);
      final rect = Rect.fromCenter(
          center: baseCenter + Offset(0, i * 3.0), width: w, height: w * .16);
      canvas.drawOval(
        rect,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = i == 1 ? 2.5 : 1.2
          ..color = color.withValues(alpha: .7 - i * .12)
          ..maskFilter = MaskFilter.blur(BlurStyle.solid, i == 1 ? 5 : 2),
      );
    }
    canvas.drawOval(
      Rect.fromCenter(
          center: baseCenter, width: radius * .9, height: radius * .13),
      Paint()
        ..color = color.withValues(alpha: .45)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 12),
    );
  }

  void _arc(Canvas canvas, Offset center, double r, double start, double sweep,
      Paint paint) {
    canvas.drawArc(
        Rect.fromCircle(center: center, radius: r), start, sweep, false, paint);
  }

  void _segments(Canvas canvas, Offset center, double r, int count, double gap,
      double rotation, Paint paint) {
    final step = math.pi * 2 / count;
    for (var i = 0; i < count; i++) {
      _arc(canvas, center, r, rotation + i * step, step * (1 - gap), paint);
    }
  }

  @override
  bool shouldRepaint(covariant _ReactorPainter old) => true;
}

/// The voice waveform under the core.
class VoiceWave extends StatefulWidget {
  const VoiceWave({super.key, required this.state, this.bars = 90});

  final JarvisState state;
  final int bars;

  @override
  State<VoiceWave> createState() => _VoiceWaveState();
}

class _VoiceWaveState extends State<VoiceWave>
    with SingleTickerProviderStateMixin {
  late final AnimationController controller =
      AnimationController(vsync: this, duration: const Duration(seconds: 10))
        ..repeat();

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final loud = widget.state == JarvisState.speaking ||
        widget.state == JarvisState.listening;
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) => CustomPaint(
        painter: _WavePainter(
          t: controller.value * 10,
          amplitude:
              loud ? 1 : (widget.state == JarvisState.thinking ? .45 : .18),
          color: widget.state.color,
          bars: widget.bars,
        ),
      ),
    );
  }
}

class _WavePainter extends CustomPainter {
  _WavePainter({
    required this.t,
    required this.amplitude,
    required this.color,
    required this.bars,
  });

  final double t;
  final double amplitude;
  final Color color;
  final int bars;

  @override
  void paint(Canvas canvas, Size size) {
    final mid = size.height / 2;
    final step = size.width / bars;
    final paint = Paint()
      ..strokeCap = StrokeCap.round
      ..strokeWidth = math.max(1.5, step * .45);
    canvas.drawLine(Offset(0, mid), Offset(size.width, mid),
        Paint()..color = color.withValues(alpha: .25));
    for (var i = 0; i < bars; i++) {
      final x = i * step + step / 2;
      final edge = math.sin(i / bars * math.pi); // quieter at the ends
      final noise = (math.sin(i * .9 + t * 7) * .5 +
              math.sin(i * 2.3 - t * 11) * .3 +
              math.sin(i * .21 + t * 3) * .2)
          .abs();
      final h = math.max(1.5, noise * edge * amplitude * mid * .95);
      paint.color = Color.lerp(color, Colors.white, noise * .4)!
          .withValues(alpha: .5 + edge * .5);
      canvas.drawLine(Offset(x, mid - h), Offset(x, mid + h), paint);
    }
  }

  @override
  bool shouldRepaint(covariant _WavePainter old) => true;
}
