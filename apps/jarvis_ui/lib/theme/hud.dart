import 'dart:math' as math;

import 'package:flutter/material.dart';

/// Colours of the Jarvis heads-up display.
class Hud {
  static const bg = Color(0xFF020814);
  static const bgDeep = Color(0xFF01040B);
  static const panel = Color(0xFF061528);
  static const panelHi = Color(0xFF0A2140);
  static const cyan = Color(0xFF1ED6FF);
  static const cyanBright = Color(0xFF8FF0FF);
  static const blue = Color(0xFF1A73FF);
  static const text = Color(0xFFDDF4FF);
  static const dim = Color(0xFF7D9DB8);
  static const faint = Color(0xFF3C5670);
  static const green = Color(0xFF2BFF88);
  static const amber = Color(0xFFFFB020);
  static const red = Color(0xFFFF3B5C);
  static const purple = Color(0xFFB45CFF);

  static TextStyle title = const TextStyle(
    color: cyanBright,
    fontSize: 15,
    fontWeight: FontWeight.w600,
    letterSpacing: .6,
  );

  static TextStyle label = const TextStyle(
    color: dim,
    fontSize: 12,
    letterSpacing: .4,
  );

  static List<Shadow> glow(Color color, [double blur = 12]) => [
        Shadow(color: color.withValues(alpha: .9), blurRadius: blur),
        Shadow(color: color.withValues(alpha: .5), blurRadius: blur * 2),
      ];

  static ThemeData theme() {
    final base = ThemeData(brightness: Brightness.dark, useMaterial3: true);
    return base.copyWith(
      scaffoldBackgroundColor: bg,
      colorScheme: const ColorScheme.dark(
        primary: cyan,
        secondary: blue,
        surface: panel,
        error: red,
      ),
      textTheme: base.textTheme.apply(bodyColor: text, displayColor: text),
      iconTheme: const IconThemeData(color: cyan),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(
          color: panelHi,
          border: Border.all(color: cyan.withValues(alpha: .5)),
        ),
        textStyle: const TextStyle(color: text, fontSize: 12),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: bgDeep.withValues(alpha: .7),
        hintStyle: const TextStyle(color: faint),
        isDense: true,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(4),
          borderSide: BorderSide(color: cyan.withValues(alpha: .3)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(4),
          borderSide: const BorderSide(color: cyan),
        ),
      ),
      scrollbarTheme: ScrollbarThemeData(
        thumbColor: WidgetStatePropertyAll(cyan.withValues(alpha: .35)),
        thickness: const WidgetStatePropertyAll(3),
      ),
      dividerColor: cyan.withValues(alpha: .15),
      snackBarTheme: const SnackBarThemeData(
        backgroundColor: panelHi,
        contentTextStyle: TextStyle(color: text),
      ),
    );
  }
}

/// A cut-corner outline, the shape of every HUD frame.
Path hudFramePath(Size size, {double cut = 14}) {
  final c = math.min(cut, math.min(size.width, size.height) / 3);
  return Path()
    ..moveTo(c, 0)
    ..lineTo(size.width - c * 2.5, 0)
    ..lineTo(size.width - c * 1.8, c * .45)
    ..lineTo(size.width, c * .45)
    ..lineTo(size.width, size.height - c)
    ..lineTo(size.width - c, size.height)
    ..lineTo(c * 2.5, size.height)
    ..lineTo(c * 1.8, size.height - c * .45)
    ..lineTo(0, size.height - c * .45)
    ..lineTo(0, c)
    ..close();
}

class HudFramePainter extends CustomPainter {
  HudFramePainter({
    this.color = Hud.cyan,
    this.fill = true,
    this.highlight = false,
    this.cut = 14,
  });

  final Color color;
  final bool fill;
  final bool highlight;
  final double cut;

  @override
  void paint(Canvas canvas, Size size) {
    final path = hudFramePath(size, cut: cut);
    if (fill) {
      canvas.drawPath(
        path,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [
              (highlight ? Hud.panelHi : Hud.panel).withValues(alpha: .88),
              Hud.bgDeep.withValues(alpha: .82),
            ],
          ).createShader(Offset.zero & size),
      );
    }
    // Soft glow, then the crisp line on top.
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3
        ..color = color.withValues(alpha: highlight ? .45 : .22)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 6),
    );
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1
        ..color = color.withValues(alpha: highlight ? .95 : .55),
    );

    // Bright accents on two corners.
    final accent = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.4
      ..strokeCap = StrokeCap.square
      ..color = color;
    final c = math.min(cut, math.min(size.width, size.height) / 3);
    canvas.drawLine(Offset(c, 0), Offset(c + 46, 0), accent);
    canvas.drawLine(
        const Offset(0, 0) + Offset(0, c), Offset(0, c + 26), accent);
    canvas.drawLine(Offset(size.width - c, size.height),
        Offset(size.width - c - 46, size.height), accent);
    canvas.drawLine(Offset(size.width, size.height - c),
        Offset(size.width, size.height - c - 26), accent);
  }

  @override
  bool shouldRepaint(covariant HudFramePainter old) =>
      old.color != color || old.highlight != highlight || old.fill != fill;
}

/// A HUD panel with an icon and title.
class HudPanel extends StatelessWidget {
  const HudPanel({
    super.key,
    this.title,
    this.icon,
    this.trailing,
    required this.child,
    this.padding = const EdgeInsets.fromLTRB(16, 12, 16, 14),
    this.color = Hud.cyan,
    this.highlight = false,
  });

  final String? title;
  final IconData? icon;
  final Widget? trailing;
  final Widget child;
  final EdgeInsets padding;
  final Color color;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    // In a fixed-height slot the content fills the panel; in a scrolling list
    // (unbounded height) it takes only the room it needs.
    return LayoutBuilder(builder: (context, constraints) {
      final fill = constraints.maxHeight.isFinite;
      return CustomPaint(
        painter: HudFramePainter(color: color, highlight: highlight),
        child: Padding(
          padding: padding,
          child: Column(
            mainAxisSize: fill ? MainAxisSize.max : MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (title != null) ...[
                Row(
                  children: [
                    if (icon != null) ...[
                      Icon(icon,
                          size: 18, color: color, shadows: Hud.glow(color, 6)),
                      const SizedBox(width: 10),
                    ],
                    Expanded(
                      child: Text(
                        title!,
                        style: Hud.title.copyWith(shadows: Hud.glow(color, 8)),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (trailing != null) trailing!,
                  ],
                ),
                const SizedBox(height: 10),
              ],
              if (fill) Expanded(child: child) else child,
            ],
          ),
        ),
      );
    });
  }
}

/// A small framed tile, such as a quick-app or smart-home button.
class HudTile extends StatefulWidget {
  const HudTile({
    super.key,
    required this.child,
    this.onTap,
    this.color = Hud.cyan,
    this.active = false,
    this.tooltip,
  });

  final Widget child;
  final VoidCallback? onTap;
  final Color color;
  final bool active;
  final String? tooltip;

  @override
  State<HudTile> createState() => _HudTileState();
}

class _HudTileState extends State<HudTile> {
  bool hover = false;

  @override
  Widget build(BuildContext context) {
    final tile = MouseRegion(
      cursor:
          widget.onTap == null ? MouseCursor.defer : SystemMouseCursors.click,
      onEnter: (_) => setState(() => hover = true),
      onExit: (_) => setState(() => hover = false),
      child: GestureDetector(
        onTap: widget.onTap,
        child: AnimatedScale(
          duration: const Duration(milliseconds: 140),
          scale: hover && widget.onTap != null ? 1.04 : 1,
          child: CustomPaint(
            painter: HudFramePainter(
              color: widget.color,
              highlight: hover || widget.active,
              cut: 8,
            ),
            child:
                Padding(padding: const EdgeInsets.all(8), child: widget.child),
          ),
        ),
      ),
    );
    return widget.tooltip == null
        ? tile
        : Tooltip(message: widget.tooltip!, child: tile);
  }
}

/// A flat HUD button.
class HudButton extends StatelessWidget {
  const HudButton({
    super.key,
    required this.label,
    this.icon,
    this.onPressed,
    this.color = Hud.cyan,
    this.dense = false,
  });

  final String label;
  final IconData? icon;
  final VoidCallback? onPressed;
  final Color color;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null;
    final shade = enabled ? color : Hud.faint;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onPressed,
        hoverColor: color.withValues(alpha: .12),
        splashColor: color.withValues(alpha: .25),
        child: Container(
          padding: EdgeInsets.symmetric(
              horizontal: dense ? 10 : 14, vertical: dense ? 6 : 9),
          decoration: BoxDecoration(
            color: shade.withValues(alpha: .08),
            border: Border.all(color: shade.withValues(alpha: .6)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[
                Icon(icon, size: dense ? 14 : 16, color: shade),
                const SizedBox(width: 8),
              ],
              Text(
                label,
                style: TextStyle(
                  color: enabled ? Hud.text : Hud.faint,
                  fontSize: dense ? 12 : 13,
                  letterSpacing: .4,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class StatusDot extends StatelessWidget {
  const StatusDot(this.color, {super.key, this.size = 9});

  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: color,
          boxShadow: [
            BoxShadow(color: color.withValues(alpha: .8), blurRadius: 8)
          ],
        ),
      );
}

Color stateColor(String? state) {
  switch (state) {
    case 'connected':
    case 'online':
    case 'ok':
      return Hud.green;
    case 'connecting':
    case 'degraded':
      return Hud.amber;
    case 'error':
    case 'offline':
      return Hud.red;
    case 'disabled':
      return Hud.faint;
    default:
      return Hud.amber;
  }
}

/// A placeholder line shown when a panel has nothing.
class HudEmpty extends StatelessWidget {
  const HudEmpty(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) => Center(
        child: Text(text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: Hud.faint, fontSize: 12)),
      );
}

/// The dark grid behind everything, with a soft glow and faint circuit lines.
class HudBackground extends StatelessWidget {
  const HudBackground({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => CustomPaint(
        painter: _BackgroundPainter(),
        child: child,
      );
}

class _BackgroundPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    canvas.drawRect(
      rect,
      Paint()
        ..shader = const RadialGradient(
          center: Alignment(0, -.35),
          radius: 1.1,
          colors: [Color(0xFF0A2347), Hud.bg, Hud.bgDeep],
          stops: [0, .55, 1],
        ).createShader(rect),
    );
    final grid = Paint()
      ..color = Hud.cyan.withValues(alpha: .035)
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 32) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), grid);
    }
    for (double y = 0; y < size.height; y += 32) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), grid);
    }
    // Circuit traces.
    final trace = Paint()
      ..color = Hud.cyan.withValues(alpha: .07)
      ..strokeWidth = 1
      ..style = PaintingStyle.stroke;
    final random = math.Random(7);
    for (var i = 0; i < 18; i++) {
      final start = Offset(
          random.nextDouble() * size.width, random.nextDouble() * size.height);
      final run = 40 + random.nextDouble() * 160;
      final horizontal = random.nextBool();
      final mid = horizontal ? start + Offset(run, 0) : start + Offset(0, run);
      final end = mid + Offset(run * .3, run * .3);
      canvas.drawPath(
          Path()
            ..moveTo(start.dx, start.dy)
            ..lineTo(mid.dx, mid.dy)
            ..lineTo(end.dx, end.dy),
          trace);
      canvas.drawCircle(end, 2, trace);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
