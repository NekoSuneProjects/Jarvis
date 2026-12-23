import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';
import 'home.dart' show clockTime;
import 'pages.dart' show HudRow, AsyncPanel;

/// World View: a radar scope of the aircraft around home, what is overhead,
/// and a button to open the full 3D globe served by the Core.
class WorldPage extends StatefulWidget {
  const WorldPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<WorldPage> createState() => _WorldPageState();
}

class _WorldPageState extends State<WorldPage>
    with SingleTickerProviderStateMixin {
  late final AnimationController sweep =
      AnimationController(vsync: this, duration: const Duration(seconds: 4))
        ..repeat();
  Timer? timer;
  Map<String, dynamic>? home;
  List<dynamic> aircraft = [];
  String source = '';
  String? error;
  double rangeKm = 80;
  Map<String, dynamic>? selected;
  final homeInput = TextEditingController();

  JarvisStore get store => widget.store;

  @override
  void initState() {
    super.initState();
    _load();
    timer = Timer.periodic(const Duration(seconds: 8), (_) => _flights());
  }

  @override
  void dispose() {
    timer?.cancel();
    sweep.dispose();
    homeInput.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final config = await store.client.getJson('/api/v1/world/config');
      if (!mounted) return;
      setState(() => home = config['home'] as Map<String, dynamic>?);
      await _flights();
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    }
  }

  Future<void> _flights() async {
    final h = home;
    if (h == null) return;
    try {
      final json = await store.client.getJson(
          '/api/v1/world/flights?lat=${h['lat']}&lon=${h['lon']}&radiusKm=${rangeKm.round()}');
      if (!mounted) return;
      setState(() {
        aircraft = json['aircraft'] as List<dynamic>? ?? [];
        source = json['source']?.toString() ?? '';
        error = null;
        if (selected != null) {
          selected = aircraft.cast<Map<String, dynamic>?>().firstWhere(
                (a) => a?['id'] == selected!['id'],
                orElse: () => selected,
              );
        }
      });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    }
  }

  Future<void> _saveHome() async {
    final text = homeInput.text.trim();
    if (text.isEmpty) return;
    final result = await store.runTool('maps.location.save',
        {'name': 'Home', 'address': text, 'home': true}, 'Saved home: $text');
    if (result != null) await _load();
  }

  Future<void> _openGlobe() async {
    final token = store.client.apiToken;
    final uri = Uri.parse(
        '${store.client.baseUrl}/world${token.isEmpty ? '' : '?token=${Uri.encodeQueryComponent(token)}'}');
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      store.showPopup(HudPopup(
          title: 'World View',
          body: 'Open $uri in a browser.',
          icon: Icons.public));
    }
  }

  @override
  Widget build(BuildContext context) {
    final scope = HudPanel(
      title: home == null ? 'Airspace' : 'Airspace · ${home!['name']}',
      icon: Icons.radar,
      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
        for (final r in const [40.0, 80.0, 160.0])
          Padding(
            padding: const EdgeInsets.only(left: 6),
            child: HudButton(
              label: '${r.round()} km',
              dense: true,
              color: rangeKm == r ? Hud.green : Hud.cyan,
              onPressed: () {
                setState(() => rangeKm = r);
                _flights();
              },
            ),
          ),
        const SizedBox(width: 10),
        HudButton(
            label: 'Open 3D Globe',
            icon: Icons.public,
            dense: true,
            onPressed: _openGlobe),
      ]),
      child: home == null ? _setHome() : _scope(),
    );

    final side = Column(children: [
      Expanded(child: _selectedOrList()),
      const SizedBox(height: 12),
      Expanded(child: _overhead()),
      const SizedBox(height: 12),
      Expanded(child: _quakes()),
    ]);

    return LayoutBuilder(builder: (context, constraints) {
      if (constraints.maxWidth < 1000) {
        return ListView(children: [
          SizedBox(height: 560, child: scope),
          const SizedBox(height: 12),
          SizedBox(height: 900, child: side),
        ]);
      }
      return Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Expanded(flex: 3, child: scope),
        const SizedBox(width: 12),
        SizedBox(width: 400, child: side),
      ]);
    });
  }

  Widget _setHome() => Center(
        child: SizedBox(
          width: 420,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Icon(Icons.my_location, size: 48, color: Hud.cyan),
            const SizedBox(height: 12),
            const Text('Where is home?',
                style: TextStyle(color: Colors.white, fontSize: 18)),
            const SizedBox(height: 6),
            const Text(
                'The radar centres on your home. Enter a town, postcode or "lat,lon".',
                textAlign: TextAlign.center,
                style: TextStyle(color: Hud.dim)),
            const SizedBox(height: 14),
            Row(children: [
              Expanded(
                child: TextField(
                  controller: homeInput,
                  onSubmitted: (_) => _saveHome(),
                  style: const TextStyle(color: Hud.text),
                  decoration: const InputDecoration(hintText: 'Manchester, UK'),
                ),
              ),
              const SizedBox(width: 8),
              HudButton(label: 'Save', icon: Icons.check, onPressed: _saveHome),
            ]),
            if (error != null) ...[
              const SizedBox(height: 10),
              Text(error!,
                  style: const TextStyle(color: Hud.red, fontSize: 12)),
            ],
          ]),
        ),
      );

  Widget _scope() {
    return Column(children: [
      Expanded(
        child: LayoutBuilder(builder: (context, constraints) {
          final size = math.min(constraints.maxWidth, constraints.maxHeight);
          return Center(
            child: SizedBox.square(
              dimension: size,
              child: GestureDetector(
                onTapUp: (details) => _tapScope(details.localPosition, size),
                child: AnimatedBuilder(
                  animation: sweep,
                  builder: (context, _) => CustomPaint(
                    painter: _ScopePainter(
                      aircraft: aircraft,
                      rangeKm: rangeKm,
                      sweep: sweep.value * math.pi * 2,
                      selectedId: selected?['id']?.toString(),
                    ),
                  ),
                ),
              ),
            ),
          );
        }),
      ),
      Row(children: [
        StatusDot(error == null ? Hud.green : Hud.red, size: 7),
        const SizedBox(width: 8),
        Text(error ?? '${aircraft.length} contacts · ADS-B via $source',
            style: Hud.label),
        const Spacer(),
        Text('Tap a contact for details', style: Hud.label),
      ]),
    ]);
  }

  void _tapScope(Offset at, double size) {
    final center = Offset(size / 2, size / 2);
    final radius = size / 2 - 24;
    Map<String, dynamic>? best;
    var bestDistance = 24.0;
    for (final a in aircraft.cast<Map<String, dynamic>>()) {
      final p = _ScopePainter.position(a, center, radius, rangeKm);
      if (p == null) continue;
      final d = (p - at).distance;
      if (d < bestDistance) {
        bestDistance = d;
        best = a;
      }
    }
    setState(() => selected = best);
  }

  Widget _selectedOrList() {
    final a = selected;
    if (a == null) {
      final nearest = aircraft.take(25).toList();
      return HudPanel(
        title: 'Nearest contacts',
        icon: Icons.flight,
        child: nearest.isEmpty
            ? const HudEmpty('No aircraft in range')
            : ListView(children: [
                for (final f in nearest)
                  InkWell(
                    onTap: () =>
                        setState(() => selected = f as Map<String, dynamic>),
                    child: HudRow(
                      title:
                          '${f['callsign'] ?? f['registration'] ?? f['id']}  ${f['type'] ?? ''}',
                      subtitle:
                          '${_alt(f['altitude'])} · ${f['distanceKm']} km at ${f['bearing']}°',
                      color: _altColor(
                          f['altitude'] as num?, f['onGround'] == true),
                    ),
                  ),
              ]),
      );
    }
    return HudPanel(
      title: '${a['callsign'] ?? a['id']}',
      icon: Icons.flight_takeoff,
      highlight: true,
      trailing: InkWell(
          onTap: () => setState(() => selected = null),
          child: const Icon(Icons.close, size: 16, color: Hud.dim)),
      child: ListView(children: [
        for (final (k, v) in [
          ('Type', a['type']),
          ('Registration', a['registration']),
          ('Altitude', _alt(a['altitude'])),
          (
            'Speed',
            a['speed'] == null ? null : '${(a['speed'] as num).round()} kt'
          ),
          (
            'Heading',
            a['track'] == null ? null : '${(a['track'] as num).round()}°'
          ),
          ('Distance', '${a['distanceKm']} km, bearing ${a['bearing']}°'),
          ('Squawk', a['squawk']),
          ('Emergency', a['emergency']),
        ])
          if (v != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(children: [
                SizedBox(width: 100, child: Text(k, style: Hud.label)),
                Expanded(
                    child: Text('$v', style: const TextStyle(color: Hud.text))),
              ]),
            ),
        const SizedBox(height: 10),
        Wrap(spacing: 8, runSpacing: 8, children: [
          HudButton(
            label: 'ATC',
            icon: Icons.headset_mic_outlined,
            dense: true,
            onPressed: () async {
              final result = await store
                  .runTool('world.atc.channels', {'flight': a['id']});
              final channels =
                  (result?['channels'] as List<dynamic>? ?? []).take(8);
              store.showPopup(HudPopup(
                title: 'ATC near ${a['callsign'] ?? a['id']}',
                body: channels.isEmpty
                    ? 'No channels found.'
                    : channels
                        .map((c) =>
                            '${(c['frequencyMhz'] as num).toStringAsFixed(3)}  ${c['airport']} ${c['description'] ?? c['type']}')
                        .join('\n'),
                icon: Icons.headset_mic_outlined,
                duration: const Duration(seconds: 25),
              ));
            },
          ),
          HudButton(
              label: 'Track on globe',
              icon: Icons.public,
              dense: true,
              onPressed: () {
                store.runTool('world.flights.find', {'query': a['id']});
                _openGlobe();
              }),
        ]),
      ]),
    );
  }

  Widget _overhead() {
    return AsyncPanel(
      // Rebuilt once the home location has loaded.
      key: ValueKey('passes-${home?['lat']},${home?['lon']}'),
      title: 'ISS passes over home',
      icon: Icons.satellite_alt,
      empty: home == null
          ? 'Set a home location first'
          : 'No passes in the next day',
      load: () async {
        if (home == null) return [];
        final json = await store.client.getJson(
            '/api/v1/world/passes?lat=${home!['lat']}&lon=${home!['lon']}&name=ISS&hours=48');
        return json['passes'] as List<dynamic>? ?? [];
      },
      builder: (context, items, _) => ListView(children: [
        for (final p in items.take(6))
          HudRow(
            title:
                '${_day(p['rise'])} ${clockTime(DateTime.parse(p['rise']).toLocal())} · up to ${p['maxElevation']}°',
            subtitle: p['visible'] == true
                ? 'Visible to the eye'
                : 'Not visible (daylight or in shadow)',
            color: p['visible'] == true ? Hud.green : Hud.faint,
            leading: Icon(Icons.satellite_alt,
                size: 16, color: p['visible'] == true ? Hud.green : Hud.dim),
          ),
      ]),
    );
  }

  Widget _quakes() {
    return AsyncPanel(
      title: 'Earthquakes · last 24 h',
      icon: Icons.waves,
      load: () async {
        final json = await store.client.getJson('/api/v1/world/quakes?min=4');
        final list = (json['earthquakes'] as List<dynamic>? ?? []).toList()
          ..sort((a, b) =>
              (b['magnitude'] as num).compareTo(a['magnitude'] as num));
        return list;
      },
      empty: 'No earthquakes above M4 today',
      builder: (context, items, _) => ListView(children: [
        for (final q in items.take(10))
          HudRow(
            title:
                'M${(q['magnitude'] as num).toStringAsFixed(1)}  ${q['place']}',
            subtitle:
                '${_day(q['time'])} ${clockTime(DateTime.parse(q['time']).toLocal())} · ${q['depthKm']} km deep${q['tsunami'] == true ? ' · TSUNAMI' : ''}',
            color: (q['magnitude'] as num) >= 6 ? Hud.red : Hud.amber,
          ),
      ]),
    );
  }

  static String _day(dynamic iso) {
    final d = DateTime.tryParse(iso.toString())?.toLocal();
    if (d == null) return '';
    final now = DateTime.now();
    if (d.year == now.year && d.month == now.month && d.day == now.day) {
      return 'Today';
    }
    final tomorrow = now.add(const Duration(days: 1));
    if (d.day == tomorrow.day && d.month == tomorrow.month) return 'Tomorrow';
    return '${d.day}/${d.month}';
  }

  static String _alt(dynamic feet) {
    if (feet == null) return 'altitude unknown';
    if (feet == 0) return 'on the ground';
    return '${(feet as num).round()} ft';
  }

  static Color _altColor(num? feet, bool ground) {
    if (ground) return Hud.dim;
    final f = (feet ?? 0).toDouble();
    if (f < 10000) return Hud.green;
    if (f < 30000) return Hud.cyan;
    return Hud.cyanBright;
  }
}

class _ScopePainter extends CustomPainter {
  _ScopePainter({
    required this.aircraft,
    required this.rangeKm,
    required this.sweep,
    required this.selectedId,
  });

  final List<dynamic> aircraft;
  final double rangeKm;
  final double sweep;
  final String? selectedId;

  static Offset? position(
      Map<String, dynamic> a, Offset center, double radius, double rangeKm) {
    final d = (a['distanceKm'] as num?)?.toDouble();
    final b = (a['bearing'] as num?)?.toDouble();
    if (d == null || b == null || d > rangeKm) return null;
    final r = d / rangeKm * radius;
    final angle = (b - 90) * math.pi / 180;
    return center + Offset(math.cos(angle) * r, math.sin(angle) * r);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = size.shortestSide / 2 - 24;

    canvas.drawCircle(
        center,
        radius,
        Paint()
          ..shader = RadialGradient(colors: [
            Hud.cyan.withValues(alpha: .08),
            Hud.bgDeep.withValues(alpha: .6)
          ]).createShader(Rect.fromCircle(center: center, radius: radius)));
    final ring = Paint()
      ..style = PaintingStyle.stroke
      ..color = Hud.cyan.withValues(alpha: .25);
    for (var i = 1; i <= 4; i++) {
      canvas.drawCircle(center, radius * i / 4, ring);
      _text(canvas, '${(rangeKm * i / 4).round()} km',
          center + Offset(4, -radius * i / 4 + 2), Hud.faint, 10);
    }
    canvas.drawCircle(
        center,
        radius,
        ring
          ..color = Hud.cyan.withValues(alpha: .7)
          ..strokeWidth = 1.5);
    for (var deg = 0; deg < 360; deg += 30) {
      final a = (deg - 90) * math.pi / 180;
      canvas.drawLine(center + Offset(math.cos(a), math.sin(a)) * (radius - 8),
          center + Offset(math.cos(a), math.sin(a)) * radius, ring);
      final label = const {0: 'N', 90: 'E', 180: 'S', 270: 'W'}[deg] ?? '$deg';
      _text(
          canvas,
          label,
          center + Offset(math.cos(a), math.sin(a)) * (radius + 12),
          deg % 90 == 0 ? Hud.cyanBright : Hud.dim,
          11,
          centered: true);
    }
    canvas.drawLine(center - Offset(radius, 0), center + Offset(radius, 0),
        ring..color = Hud.cyan.withValues(alpha: .1));
    canvas.drawLine(
        center - Offset(0, radius), center + Offset(0, radius), ring);

    // The sweep and its fading wake.
    final start = sweep - math.pi / 2;
    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      start - 0.9,
      0.9,
      true,
      Paint()
        ..shader = SweepGradient(
          startAngle: start - 0.9,
          endAngle: start,
          colors: [Colors.transparent, Hud.green.withValues(alpha: .28)],
          tileMode: TileMode.clamp,
        ).createShader(Rect.fromCircle(center: center, radius: radius)),
    );
    canvas.drawLine(
        center,
        center + Offset(math.cos(start), math.sin(start)) * radius,
        Paint()
          ..color = Hud.green
          ..strokeWidth = 1.5);

    canvas.drawCircle(center, 4, Paint()..color = Hud.cyanBright);

    for (final raw in aircraft) {
      final a = raw as Map<String, dynamic>;
      final p = position(a, center, radius, rangeKm);
      if (p == null) continue;
      // Contacts glow as the sweep passes over them, then fade.
      final angle = (((a['bearing'] as num).toDouble() - 90) * math.pi / 180);
      var behind = (start - angle) % (math.pi * 2);
      if (behind < 0) behind += math.pi * 2;
      final glow = (1 - behind / (math.pi * 2)).clamp(.35, 1.0);
      final ground = a['onGround'] == true;
      final feet = (a['altitude'] as num?)?.toDouble() ?? 0;
      final emergency = a['emergency'] != null;
      final color = emergency
          ? Hud.red
          : ground
              ? Hud.dim
              : feet < 10000
                  ? Hud.green
                  : feet < 30000
                      ? Hud.cyan
                      : Hud.cyanBright;
      final selected = a['id']?.toString() == selectedId;

      final track = (a['track'] as num?)?.toDouble();
      if (track != null && !ground) {
        final t = (track - 90) * math.pi / 180;
        final speed = ((a['speed'] as num?) ?? 0).toDouble();
        canvas.drawLine(
            p,
            p + Offset(math.cos(t), math.sin(t)) * (6 + speed / 40),
            Paint()
              ..color = color.withValues(alpha: glow * .8)
              ..strokeWidth = 1.2);
      }
      canvas.drawRect(Rect.fromCenter(center: p, width: 6, height: 6),
          Paint()..color = color.withValues(alpha: glow));
      if (selected) {
        canvas.drawRect(
            Rect.fromCenter(center: p, width: 18, height: 18),
            Paint()
              ..style = PaintingStyle.stroke
              ..color = Colors.white
              ..strokeWidth = 1.5);
      }
      final label = a['callsign']?.toString() ?? a['id'].toString();
      _text(canvas, label, p + const Offset(7, -12),
          color.withValues(alpha: glow), 10);
      if (!ground && a['altitude'] != null) {
        _text(canvas, 'FL${(feet / 100).round().toString().padLeft(3, '0')}',
            p + const Offset(7, 0), Hud.dim.withValues(alpha: glow), 9);
      }
    }
  }

  void _text(Canvas canvas, String text, Offset at, Color color, double size,
      {bool centered = false}) {
    final painter = TextPainter(
      text: TextSpan(
          text: text,
          style:
              TextStyle(color: color, fontSize: size, fontFamily: 'monospace')),
      textDirection: TextDirection.ltr,
    )..layout();
    painter.paint(canvas,
        centered ? at - Offset(painter.width / 2, painter.height / 2) : at);
  }

  @override
  bool shouldRepaint(covariant _ScopePainter old) => true;
}
