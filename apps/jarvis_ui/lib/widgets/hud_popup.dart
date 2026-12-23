import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';
import 'arc_reactor.dart';

/// Pop-ups stacked on the right of the screen.
class HudPopupLayer extends StatelessWidget {
  const HudPopupLayer({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    return Positioned(
      top: 84,
      right: 18,
      width: 380,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          for (final popup in store.popups)
            Padding(
              key: ValueKey(popup.id),
              padding: const EdgeInsets.only(bottom: 12),
              child: HoloWindow(
                popup: popup,
                onClose: () => store.closePopup(popup.id),
              ),
            ),
        ],
      ),
    );
  }
}

/// A window that opens like a hologram: a line of light, then the frame, then
/// the content flickers in and the text types itself out.
class HoloWindow extends StatefulWidget {
  const HoloWindow({super.key, required this.popup, required this.onClose});

  final HudPopup popup;
  final VoidCallback onClose;

  @override
  State<HoloWindow> createState() => _HoloWindowState();
}

class _HoloWindowState extends State<HoloWindow> with TickerProviderStateMixin {
  late final AnimationController open = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 650),
  )..forward();
  late final AnimationController scan = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2400),
  )..repeat();
  bool busy = false;

  @override
  void dispose() {
    open.dispose();
    scan.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final popup = widget.popup;
    final color = popup.color;
    return AnimatedBuilder(
      animation: Listenable.merge([open, scan]),
      builder: (context, _) {
        final t = open.value;
        // 0-.3: a line grows across; .3-.6: it opens downwards; then content.
        final width = Curves.easeOutCubic.transform((t / .3).clamp(0, 1));
        final height =
            Curves.easeOutBack.transform(((t - .3) / .3).clamp(0, 1));
        final content = ((t - .55) / .45).clamp(0.0, 1.0);
        final flicker = content < 1 && (t * 40).floor().isOdd ? .55 : 1.0;
        return Align(
          alignment: Alignment.topRight,
          child: Transform(
            alignment: Alignment.centerRight,
            transform: Matrix4.identity()
              ..setEntry(3, 2, .0012)
              ..rotateY(-.18 * (1 - t)),
            child: FractionallySizedBox(
              widthFactor: math.max(.04, width),
              alignment: Alignment.centerRight,
              child: ClipRect(
                child: Align(
                  alignment: Alignment.topCenter,
                  heightFactor: math.max(.02, height),
                  child: CustomPaint(
                    painter:
                        HudFramePainter(color: color, highlight: true, cut: 12),
                    foregroundPainter: _ScanPainter(color, scan.value),
                    child: Opacity(
                      opacity: content * flicker,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 10, 14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Row(
                              children: [
                                Icon(popup.icon,
                                    color: color,
                                    size: 18,
                                    shadows: Hud.glow(color, 6)),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    popup.title.toUpperCase(),
                                    style: Hud.title.copyWith(
                                      color: color,
                                      letterSpacing: 2,
                                      fontSize: 13,
                                      shadows: Hud.glow(color, 8),
                                    ),
                                  ),
                                ),
                                InkWell(
                                  onTap: widget.onClose,
                                  child: const Padding(
                                    padding: EdgeInsets.all(4),
                                    child: Icon(Icons.close,
                                        size: 16, color: Hud.dim),
                                  ),
                                ),
                              ],
                            ),
                            Container(
                              margin: const EdgeInsets.symmetric(vertical: 8),
                              height: 1,
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                    colors: [color, Colors.transparent]),
                              ),
                            ),
                            if (popup.body.isNotEmpty)
                              popup.typewriter
                                  ? Typewriter(popup.body, start: content > 0)
                                  : Text(popup.body,
                                      style: const TextStyle(
                                          color: Hud.text,
                                          fontSize: 13,
                                          height: 1.35)),
                            if (popup.actions.isNotEmpty) ...[
                              const SizedBox(height: 12),
                              Wrap(
                                spacing: 8,
                                runSpacing: 8,
                                children: [
                                  for (final action in popup.actions)
                                    HudButton(
                                      label: action.label,
                                      color: action.color,
                                      dense: true,
                                      onPressed: busy
                                          ? null
                                          : () async {
                                              setState(() => busy = true);
                                              try {
                                                await action.onPressed();
                                              } catch (_) {}
                                              widget.onClose();
                                            },
                                    ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _ScanPainter extends CustomPainter {
  _ScanPainter(this.color, this.t);

  final Color color;
  final double t;

  @override
  void paint(Canvas canvas, Size size) {
    // Faint scan lines and one bright line sweeping down.
    final lines = Paint()..color = color.withValues(alpha: .035);
    for (double y = 0; y < size.height; y += 3) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), lines);
    }
    final y = t * size.height;
    canvas.drawRect(
      Rect.fromLTWH(0, y - 14, size.width, 14),
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Colors.transparent, color.withValues(alpha: .12)],
        ).createShader(Rect.fromLTWH(0, y - 14, size.width, 14)),
    );
  }

  @override
  bool shouldRepaint(covariant _ScanPainter old) => old.t != t;
}

/// Text that types itself out, with a blinking cursor.
class Typewriter extends StatefulWidget {
  const Typewriter(this.text, {super.key, this.start = true, this.style});

  final String text;
  final bool start;
  final TextStyle? style;

  @override
  State<Typewriter> createState() => _TypewriterState();
}

class _TypewriterState extends State<Typewriter> {
  int shown = 0;
  Timer? timer;
  bool cursor = true;

  @override
  void initState() {
    super.initState();
    _run();
  }

  @override
  void didUpdateWidget(covariant Typewriter old) {
    super.didUpdateWidget(old);
    if (old.text != widget.text) {
      shown = 0;
      _run();
    }
  }

  void _run() {
    timer?.cancel();
    // Long replies type faster so they never take more than about 3 seconds.
    final step = math.max(1, widget.text.length ~/ 180);
    timer = Timer.periodic(const Duration(milliseconds: 16), (t) {
      if (!mounted || !widget.start) return;
      setState(() {
        if (shown < widget.text.length) {
          shown = math.min(widget.text.length, shown + step);
        } else if (t.tick % 30 == 0) {
          cursor = !cursor;
        }
      });
    });
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final done = shown >= widget.text.length;
    return SelectableText.rich(
      TextSpan(
        style: widget.style ??
            const TextStyle(color: Hud.text, fontSize: 13, height: 1.4),
        children: [
          TextSpan(text: widget.text.substring(0, shown)),
          TextSpan(
            text: '▌',
            style: TextStyle(
                color: Hud.cyan.withValues(alpha: !done || cursor ? 1 : 0)),
          ),
        ],
      ),
    );
  }
}

/// The holographic command console: talk to Jarvis from anywhere.
class HoloConsole extends StatefulWidget {
  const HoloConsole({super.key, required this.store, required this.onClose});

  final JarvisStore store;
  final VoidCallback onClose;

  @override
  State<HoloConsole> createState() => _HoloConsoleState();
}

class _HoloConsoleState extends State<HoloConsole>
    with SingleTickerProviderStateMixin {
  final input = TextEditingController();
  final focus = FocusNode();
  late final AnimationController open = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 500),
  )..forward();
  String? reply;
  String? asked;

  @override
  void initState() {
    super.initState();
    focus.requestFocus();
  }

  @override
  void dispose() {
    input.dispose();
    focus.dispose();
    open.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final text = input.text.trim();
    if (text.isEmpty) return;
    input.clear();
    setState(() {
      asked = text;
      reply = null;
    });
    final answer = await widget.store.send(text);
    if (mounted) setState(() => reply = answer);
    focus.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    return Stack(
      children: [
        // Dim the dashboard behind.
        Positioned.fill(
          child: GestureDetector(
            onTap: widget.onClose,
            child: FadeTransition(
              opacity: open,
              child: Container(color: Hud.bgDeep.withValues(alpha: .6)),
            ),
          ),
        ),
        Center(
          child: AnimatedBuilder(
            animation: open,
            builder: (context, child) {
              final t = Curves.easeOutBack.transform(open.value);
              return Opacity(
                opacity: open.value,
                child: Transform.scale(
                  scaleX: .6 + .4 * t,
                  scaleY: .05 + .95 * Curves.easeOutCubic.transform(open.value),
                  child: child,
                ),
              );
            },
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 720, maxHeight: 560),
              child: AnimatedBuilder(
                animation: store,
                builder: (context, _) => CustomPaint(
                  painter: HudFramePainter(
                      color: store.state.color, highlight: true, cut: 18),
                  child: Padding(
                    padding: const EdgeInsets.all(22),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            SizedBox(
                              width: 74,
                              height: 74,
                              child:
                                  ArcReactor(state: store.state, version: ''),
                            ),
                            const SizedBox(width: 16),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text('JARVIS COMMAND INTERFACE',
                                      style: Hud.title.copyWith(
                                          letterSpacing: 2.5,
                                          shadows: Hud.glow(Hud.cyan, 8))),
                                  const SizedBox(height: 4),
                                  Text(store.state.label,
                                      style:
                                          TextStyle(color: store.state.color)),
                                ],
                              ),
                            ),
                            IconButton(
                              onPressed: widget.onClose,
                              icon: const Icon(Icons.close, color: Hud.dim),
                            ),
                          ],
                        ),
                        const SizedBox(height: 16),
                        if (asked != null)
                          Text('> $asked',
                              style: const TextStyle(
                                  color: Hud.dim, fontFamily: 'monospace')),
                        if (asked != null) const SizedBox(height: 10),
                        Flexible(
                          child: SingleChildScrollView(
                            child: reply != null
                                ? Typewriter(reply!,
                                    style: const TextStyle(
                                        color: Hud.text,
                                        fontSize: 15,
                                        height: 1.45))
                                : asked != null
                                    ? SizedBox(
                                        height: 40,
                                        child: VoiceWave(
                                            state: store.state, bars: 60))
                                    : const Text(
                                        'How can I help? Try "what\'s my day look like", '
                                        '"turn off the lights" or "play some music".',
                                        style: TextStyle(color: Hud.dim),
                                      ),
                          ),
                        ),
                        const SizedBox(height: 16),
                        TextField(
                          controller: input,
                          focusNode: focus,
                          enabled: !store.chatting,
                          onSubmitted: (_) => _send(),
                          style: const TextStyle(color: Hud.text, fontSize: 15),
                          decoration: InputDecoration(
                            hintText: 'Speak your command...',
                            prefixIcon: const Icon(Icons.chevron_right,
                                color: Hud.cyan),
                            suffixIcon: IconButton(
                              onPressed: store.chatting ? null : _send,
                              icon: const Icon(Icons.send, color: Hud.cyan),
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                            'Esc to close · Ctrl+Space to open from anywhere',
                            style: TextStyle(color: Hud.faint, fontSize: 11)),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
