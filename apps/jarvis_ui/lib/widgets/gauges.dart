import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/hud.dart';

/// A round percentage gauge.
class RingGauge extends StatelessWidget {
  const RingGauge({
    super.key,
    required this.label,
    required this.value,
    this.color = Hud.cyan,
    this.size = 84,
    this.suffix = '%',
  });

  final String label;
  final double? value;
  final Color color;
  final double size;
  final String suffix;

  @override
  Widget build(BuildContext context) {
    final shown = value;
    final warn = shown != null && shown >= 90;
    final tint = warn ? Hud.red : color;
    return SizedBox.square(
      dimension: size,
      child: TweenAnimationBuilder<double>(
        tween: Tween(end: (shown ?? 0).clamp(0, 100) / 100),
        duration: const Duration(milliseconds: 700),
        curve: Curves.easeOutCubic,
        builder: (context, fraction, _) => CustomPaint(
          painter: _RingPainter(fraction: fraction, color: tint),
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(label,
                    style: const TextStyle(color: Hud.text, fontSize: 11)),
                Text(
                  shown == null ? '--' : '${shown.round()}$suffix',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: size * .2,
                    fontWeight: FontWeight.w600,
                    shadows: Hud.glow(tint, 6),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter({required this.fraction, required this.color});

  final double fraction;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final r = size.shortestSide / 2 - 5;
    final rect = Rect.fromCircle(center: center, radius: r);
    canvas.drawCircle(
        center,
        r,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 6
          ..color = Hud.panelHi);
    canvas.drawCircle(
        center,
        r - 7,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1
          ..color = color.withValues(alpha: .25));
    canvas.drawArc(
      rect,
      -math.pi / 2,
      math.pi * 2 * fraction,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 6
        ..strokeCap = StrokeCap.round
        ..shader = SweepGradient(
          startAngle: -math.pi / 2,
          endAngle: math.pi * 1.5,
          colors: [Hud.blue, color, Colors.white],
          stops: const [0, .7, 1],
          transform: const GradientRotation(-math.pi / 2),
        ).createShader(rect)
        ..maskFilter = const MaskFilter.blur(BlurStyle.solid, 3),
    );
  }

  @override
  bool shouldRepaint(covariant _RingPainter old) =>
      old.fraction != fraction || old.color != color;
}

/// A small line chart with a glow and a filled area.
class Sparkline extends StatelessWidget {
  const Sparkline({
    super.key,
    required this.values,
    this.color = Hud.cyan,
    this.max,
    this.framed = true,
  });

  final List<double> values;
  final Color color;
  final double? max;
  final bool framed;

  @override
  Widget build(BuildContext context) => CustomPaint(
        painter: _SparkPainter(values, color, max, framed),
        size: Size.infinite,
      );
}

class _SparkPainter extends CustomPainter {
  _SparkPainter(this.values, this.color, this.max, this.framed);

  final List<double> values;
  final Color color;
  final double? max;
  final bool framed;

  @override
  void paint(Canvas canvas, Size size) {
    if (framed) {
      canvas.drawRect(
          Offset.zero & size,
          Paint()
            ..style = PaintingStyle.stroke
            ..color = color.withValues(alpha: .25));
      final grid = Paint()..color = color.withValues(alpha: .07);
      for (var i = 1; i < 4; i++) {
        final y = size.height * i / 4;
        canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
      }
    }
    if (values.length < 2) return;
    final top = max ?? values.reduce(math.max) * 1.15;
    final ceiling = top <= 0 ? 1 : top;
    final points = <Offset>[
      for (var i = 0; i < values.length; i++)
        Offset(
          i / (values.length - 1) * size.width,
          size.height -
              (values[i] / ceiling).clamp(0, 1) * (size.height - 4) -
              2,
        ),
    ];
    final line = Path()..moveTo(points.first.dx, points.first.dy);
    for (var i = 1; i < points.length; i++) {
      final a = points[i - 1];
      final b = points[i];
      line.quadraticBezierTo(a.dx, a.dy, (a.dx + b.dx) / 2, (a.dy + b.dy) / 2);
    }
    line.lineTo(points.last.dx, points.last.dy);
    final area = Path.from(line)
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(
        area,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [color.withValues(alpha: .35), Colors.transparent],
          ).createShader(Offset.zero & size));
    canvas.drawPath(
        line,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.6
          ..color = color
          ..maskFilter = const MaskFilter.blur(BlurStyle.solid, 2));
  }

  @override
  bool shouldRepaint(covariant _SparkPainter old) =>
      old.values != values || old.color != color;
}

String formatRate(num? bytesPerSecond) {
  if (bytesPerSecond == null) return '--';
  final b = bytesPerSecond.toDouble();
  if (b >= 1024 * 1024) return '${(b / 1024 / 1024).toStringAsFixed(1)} MB/s';
  if (b >= 1024) return '${(b / 1024).toStringAsFixed(1)} KB/s';
  return '${b.round()} B/s';
}

String formatUptime(num? seconds) {
  if (seconds == null) return '--';
  final s = seconds.toInt();
  final d = s ~/ 86400;
  final h = (s % 86400) ~/ 3600;
  final m = (s % 3600) ~/ 60;
  return d > 0 ? '${d}d ${h}h ${m}m' : '${h}h ${m}m';
}
