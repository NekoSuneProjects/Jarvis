import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';
import '../widgets/arc_reactor.dart';
import '../widgets/gauges.dart';
import 'streaming.dart';

class HomePage extends StatelessWidget {
  const HomePage({
    super.key,
    required this.store,
    required this.onOpenConsole,
    required this.onNavigate,
  });

  final JarvisStore store;
  final VoidCallback onOpenConsole;
  final void Function(String page) onNavigate;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      final roomy =
          constraints.maxHeight >= 760 && constraints.maxWidth >= 1250;
      final top = Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
              width: 290,
              child: AiProvidersPanel(
                  store: store, onManage: () => onNavigate('AI Providers'))),
          Expanded(child: _core()),
          SizedBox(width: 470, child: SystemMonitorPanel(store: store)),
        ],
      );
      final middle = Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(width: 280, child: QuickAppsPanel(store: store)),
          const SizedBox(width: 12),
          Expanded(flex: 30, child: MediaPanel(store: store)),
          const SizedBox(width: 12),
          Expanded(flex: 24, child: UpcomingPanel(store: store)),
        ],
      );
      final bottom = Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Without Home Assistant, the Stream panel takes the Smart Home slot.
          Expanded(
              flex: 20,
              child: store.haStates.isEmpty
                  ? StreamPanel(
                      store: store, onOpen: () => onNavigate('Streaming'))
                  : SmartHomePanel(
                      store: store, onOpen: () => onNavigate('Smart Home'))),
          const SizedBox(width: 12),
          Expanded(flex: 24, child: ActivityPanel(store: store)),
          const SizedBox(width: 12),
          Expanded(flex: 22, child: NotificationsPanel(store: store)),
        ],
      );
      if (roomy) {
        return Column(children: [
          Expanded(flex: 44, child: top),
          const SizedBox(height: 12),
          Expanded(flex: 30, child: middle),
          const SizedBox(height: 12),
          Expanded(flex: 24, child: bottom),
        ]);
      }
      // Smaller windows scroll, and narrow ones stack the panels.
      if (constraints.maxWidth < 1250) {
        return ListView(children: [
          SizedBox(height: 380, child: _core()),
          const SizedBox(height: 12),
          SizedBox(height: 300, child: SystemMonitorPanel(store: store)),
          const SizedBox(height: 12),
          SizedBox(
              height: 280,
              child: AiProvidersPanel(
                  store: store, onManage: () => onNavigate('AI Providers'))),
          const SizedBox(height: 12),
          SizedBox(height: 260, child: QuickAppsPanel(store: store)),
          const SizedBox(height: 12),
          SizedBox(height: 260, child: MediaPanel(store: store)),
          const SizedBox(height: 12),
          SizedBox(height: 240, child: UpcomingPanel(store: store)),
          const SizedBox(height: 12),
          SizedBox(
              height: 240,
              child: StreamPanel(
                  store: store, onOpen: () => onNavigate('Streaming'))),
          const SizedBox(height: 12),
          SizedBox(
              height: 200,
              child: SmartHomePanel(
                  store: store, onOpen: () => onNavigate('Smart Home'))),
          const SizedBox(height: 12),
          SizedBox(height: 240, child: ActivityPanel(store: store)),
          const SizedBox(height: 12),
          SizedBox(height: 240, child: NotificationsPanel(store: store)),
        ]);
      }
      return ListView(children: [
        SizedBox(height: 360, child: top),
        const SizedBox(height: 12),
        SizedBox(height: 270, child: middle),
        const SizedBox(height: 12),
        SizedBox(height: 210, child: bottom),
      ]);
    });
  }

  Widget _core() {
    final steps = [
      (JarvisState.listening, 'Listening...', Icons.graphic_eq),
      (JarvisState.thinking, 'Thinking...', Icons.blur_on),
      (null, 'Processing...', Icons.data_usage),
      (JarvisState.speaking, 'Speaking...', Icons.record_voice_over_outlined),
    ];
    bool activeStep(JarvisState? s) => s == null
        ? store.chatting
        : store.state == s && !(s == JarvisState.thinking && store.chatting);
    return Stack(
      children: [
        Positioned.fill(
          bottom: 40,
          child: ArcReactor(state: store.state, onTap: onOpenConsole),
        ),
        Positioned(
          left: 14,
          top: 50,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final (state, label, icon) in steps)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: AnimatedOpacity(
                    duration: const Duration(milliseconds: 300),
                    opacity: activeStep(state) ? 1 : .45,
                    child: Row(children: [
                      Icon(icon,
                          size: 20,
                          color: activeStep(state) ? Colors.white : Hud.cyan,
                          shadows:
                              activeStep(state) ? Hud.glow(Hud.cyan, 8) : null),
                      const SizedBox(width: 10),
                      Text(label,
                          style: TextStyle(
                            color: activeStep(state) ? Colors.white : Hud.text,
                            fontSize: 15,
                            shadows: activeStep(state)
                                ? Hud.glow(Hud.cyan, 8)
                                : null,
                          )),
                    ]),
                  ),
                ),
            ],
          ),
        ),
        Positioned(
          left: 40,
          right: 40,
          bottom: 0,
          height: 44,
          child: VoiceWave(state: store.state),
        ),
        Positioned(
          right: 18,
          top: 14,
          child: HudButton(
            label: 'Talk',
            icon: Icons.forum_outlined,
            dense: true,
            onPressed: onOpenConsole,
          ),
        ),
      ],
    );
  }
}

// ------------------------------------------------------------ AI providers

class AiProvidersPanel extends StatelessWidget {
  const AiProvidersPanel({super.key, required this.store, this.onManage});

  final JarvisStore store;
  final VoidCallback? onManage;

  static (IconData, Color) look(String id) {
    final lower = id.toLowerCase();
    if (lower.contains('openai')) return (Icons.hub_outlined, Colors.white);
    if (lower.contains('anthropic') || lower.contains('claude')) {
      return (Icons.auto_awesome, const Color(0xFFE8A27C));
    }
    if (lower.contains('gemini') || lower.contains('google')) {
      return (Icons.g_mobiledata, const Color(0xFF6FA8FF));
    }
    if (lower.contains('ollama') ||
        lower.contains('local') ||
        lower.contains('lm')) {
      return (Icons.memory, Colors.white);
    }
    if (lower.contains('omni')) return (Icons.alt_route, Hud.purple);
    return (Icons.psychology_outlined, Hud.cyan);
  }

  @override
  Widget build(BuildContext context) {
    final ai = store.health?['ai'] as Map<String, dynamic>?;
    final ok = ai?['ok'] == true;
    // Saved profiles, when the Core has them: tap one to switch to it.
    final profiles = store.aiProfiles?['profiles'] as List<dynamic>?;
    final providers = profiles != null && profiles.isNotEmpty
        ? [
            for (final p in profiles)
              {
                ...p as Map<String, dynamic>,
                'id': p['provider'],
                'profileId': p['id'],
                'role': p['active'] == true ? 'primary' : 'saved',
              }
          ]
        : store.providers.isNotEmpty
            ? store.providers
            : [
                if (ai != null)
                  {
                    'id': ai['provider'],
                    'model': ai['model'],
                    'role': 'primary'
                  }
              ];
    return HudPanel(
      title: 'AI Providers',
      icon: Icons.psychology_outlined,
      trailing: Row(children: [
        if (onManage != null)
          IconButton(
            tooltip: 'Manage AI providers',
            visualDensity: VisualDensity.compact,
            onPressed: onManage,
            icon: const Icon(Icons.tune, size: 17, color: Hud.dim),
          ),
        StatusDot(ok ? Hud.green : Hud.red, size: 8),
        const SizedBox(width: 6),
        Text(ok ? 'Online' : 'Offline',
            style: TextStyle(color: ok ? Hud.green : Hud.red, fontSize: 13)),
      ]),
      child: providers.isEmpty
          ? const HudEmpty('No AI provider configured')
          : ListView.separated(
              padding: EdgeInsets.zero,
              itemCount: providers.length,
              separatorBuilder: (_, __) => const SizedBox(height: 6),
              itemBuilder: (context, i) {
                final p = providers[i] as Map<String, dynamic>;
                final id = (p['id'] ?? '').toString();
                final (icon, tint) = look('$id ${p['label'] ?? ''}');
                final primary = profiles != null && profiles.isNotEmpty
                    ? p['role'] == 'primary'
                    : p['role'] == 'primary' || i == 0;
                final profileId = p['profileId']?.toString();
                return HudTile(
                  active: primary,
                  onTap: profileId != null && !primary
                      ? () => store.activateAiProfile(profileId)
                      : null,
                  child: Row(children: [
                    Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: Hud.panelHi,
                        border:
                            Border.all(color: Hud.cyan.withValues(alpha: .3)),
                      ),
                      child: Icon(icon, color: tint, size: 22),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text((p['label'] ?? p['name'] ?? id).toString(),
                              style: const TextStyle(
                                  color: Colors.white,
                                  fontWeight: FontWeight.w600)),
                          Text(
                            [
                              p['model'],
                              if (!primary)
                                profileId != null ? 'tap to switch' : 'fallback'
                            ].whereType<Object>().join(' · '),
                            overflow: TextOverflow.ellipsis,
                            style: Hud.label,
                          ),
                        ],
                      ),
                    ),
                    if (primary) StatusDot(ok ? Hud.green : Hud.red, size: 7),
                  ]),
                );
              },
            ),
    );
  }
}

// ------------------------------------------------------------ system monitor

class SystemMonitorPanel extends StatelessWidget {
  const SystemMonitorPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final live = store.live;
    double? v(String key) => (live?[key] as num?)?.toDouble();
    return HudPanel(
      title: 'System Monitor',
      icon: Icons.show_chart,
      child: LayoutBuilder(builder: (context, constraints) {
        final gauge =
            ((constraints.maxWidth - 30) / 4).clamp(60, 96).toDouble();
        return Column(
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                RingGauge(label: 'CPU', value: v('cpu'), size: gauge),
                RingGauge(label: 'RAM', value: v('memory'), size: gauge),
                RingGauge(label: 'GPU', value: v('gpu'), size: gauge),
                RingGauge(label: 'Disk', value: v('disk'), size: gauge),
              ],
            ),
            const SizedBox(height: 12),
            Expanded(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _metric(
                      'Network In',
                      Icons.south,
                      formatRate(live?['networkIn'] as num?),
                      store.history['networkIn']!,
                      Hud.cyan),
                  const SizedBox(width: 10),
                  _metric(
                      'Network Out',
                      Icons.north,
                      formatRate(live?['networkOut'] as num?),
                      store.history['networkOut']!,
                      Hud.green),
                  const SizedBox(width: 10),
                  _metric(
                      'Uptime',
                      Icons.schedule,
                      formatUptime(live?['uptime'] as num?),
                      store.history['cpu']!,
                      Hud.purple,
                      max: 100),
                ],
              ),
            ),
          ],
        );
      }),
    );
  }

  Widget _metric(String label, IconData icon, String value, List<double> series,
      Color color,
      {double? max}) {
    return Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
              child:
                  Sparkline(values: List.of(series), color: color, max: max)),
          const SizedBox(height: 6),
          Text(label, style: Hud.label),
          Row(children: [
            Icon(icon, size: 15, color: color),
            const SizedBox(width: 4),
            Flexible(
              child: Text(value,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      color: Colors.white,
                      fontSize: 15,
                      fontWeight: FontWeight.w500)),
            ),
          ]),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------ browser

class BrowserWorkspace extends StatefulWidget {
  const BrowserWorkspace({super.key, required this.store, this.large = false});

  final JarvisStore store;
  final bool large;

  @override
  State<BrowserWorkspace> createState() => _BrowserWorkspaceState();
}

class _BrowserWorkspaceState extends State<BrowserWorkspace> {
  static final tabs = <({String title, String url})>[
    (title: 'Home', url: 'https://duckduckgo.com'),
    (title: 'GitHub', url: 'https://github.com'),
    (title: 'YouTube', url: 'https://www.youtube.com'),
  ];
  static int current = 1;
  static Uint8List? preview;

  late final address = TextEditingController(text: tabs[current].url);
  bool loading = false;

  JarvisStore get store => widget.store;

  @override
  void dispose() {
    address.dispose();
    super.dispose();
  }

  String _normalise(String text) {
    final value = text.trim();
    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value;
    }
    if (value.contains('.') && !value.contains(' ')) return 'https://$value';
    return 'https://duckduckgo.com/?q=${Uri.encodeQueryComponent(value)}';
  }

  Future<void> _open(String text, {bool newTab = false}) async {
    if (text.trim().isEmpty) return;
    final url = _normalise(text);
    setState(() {
      loading = true;
      address.text = url;
      final host = Uri.tryParse(url)?.host.replaceFirst('www.', '') ?? url;
      final tab = (title: host.split('.').first, url: url);
      if (newTab) {
        tabs.add(tab);
        current = tabs.length - 1;
      } else {
        tabs[current] = tab;
      }
    });
    await store.runTool('browser.open', {'url': url, 'newTab': newTab},
        'Opened $url in browser');
    await _screenshot();
  }

  Future<void> _screenshot() async {
    setState(() => loading = true);
    final bytes = await store.client.browserPreview();
    if (!mounted) return;
    setState(() {
      loading = false;
      if (bytes != null) preview = bytes;
    });
  }

  Future<void> _inspect() async {
    final result = await store.runTool('browser.read', {});
    if (result == null) return;
    final text = (result is Map
            ? (result['text'] ?? result['content'] ?? result)
            : result)
        .toString();
    store.showPopup(HudPopup(
      title: 'Page analysis',
      body: text.length > 600 ? '${text.substring(0, 600)}...' : text,
      icon: Icons.manage_search,
      duration: const Duration(seconds: 20),
    ));
  }

  @override
  Widget build(BuildContext context) {
    return HudPanel(
      title: 'Browser Workspace',
      icon: Icons.language,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: Container(
              decoration: BoxDecoration(
                  border: Border.all(color: Hud.cyan.withValues(alpha: .3))),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _tabBar(),
                  _addressBar(),
                  Expanded(child: _view()),
                ],
              ),
            ),
          ),
          const SizedBox(width: 10),
          SizedBox(
            width: 128,
            child: ListView(
              padding: EdgeInsets.zero,
              children: [
                _side(Icons.add_box_outlined, 'New Tab',
                    () => _open('https://duckduckgo.com', newTab: true)),
                _side(Icons.travel_explore, 'Go to URL',
                    () => _open(address.text)),
                _side(Icons.photo_camera_outlined, 'Screenshot', _screenshot),
                _side(Icons.manage_search, 'Inspect', _inspect),
                _side(
                    Icons.restart_alt,
                    'Restart',
                    () => store.runTool(
                        'browser.restart', {}, 'Restarted browser')),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _side(IconData icon, String label, VoidCallback onTap) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: HudTile(
          onTap: onTap,
          child: Row(children: [
            Icon(icon, size: 17, color: Hud.cyan),
            const SizedBox(width: 8),
            Flexible(
                child: Text(label,
                    style: const TextStyle(color: Hud.text, fontSize: 12.5))),
          ]),
        ),
      );

  Widget _tabBar() {
    return SizedBox(
      height: 32,
      child: Row(children: [
        Expanded(
          child: ListView(
            scrollDirection: Axis.horizontal,
            children: [
              for (var i = 0; i < tabs.length; i++)
                InkWell(
                  onTap: () => setState(() {
                    current = i;
                    address.text = tabs[i].url;
                    store.runTool('browser.tab.switch', {'index': i});
                  }),
                  child: Container(
                    width: 130,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    decoration: BoxDecoration(
                      color: i == current ? Hud.panelHi : Colors.transparent,
                      border: Border(
                        right:
                            BorderSide(color: Hud.cyan.withValues(alpha: .2)),
                        top: BorderSide(
                            color: i == current ? Hud.cyan : Colors.transparent,
                            width: 2),
                      ),
                    ),
                    child: Row(children: [
                      Icon(i == 0 ? Icons.home_outlined : Icons.public,
                          size: 14, color: Hud.cyan),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(tabs[i].title,
                            overflow: TextOverflow.ellipsis,
                            style:
                                const TextStyle(color: Hud.text, fontSize: 12)),
                      ),
                      if (tabs.length > 1)
                        InkWell(
                          onTap: () => setState(() {
                            tabs.removeAt(i);
                            if (current >= tabs.length) {
                              current = tabs.length - 1;
                            }
                            address.text = tabs[current].url;
                            store.runTool('browser.tab.close', {'index': i});
                          }),
                          child:
                              const Icon(Icons.close, size: 12, color: Hud.dim),
                        ),
                    ]),
                  ),
                ),
            ],
          ),
        ),
        IconButton(
          iconSize: 16,
          visualDensity: VisualDensity.compact,
          onPressed: () => _open('https://duckduckgo.com', newTab: true),
          icon: const Icon(Icons.add, color: Hud.cyan),
        ),
      ]),
    );
  }

  Widget _addressBar() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
      decoration: BoxDecoration(
          border: Border.symmetric(
              horizontal: BorderSide(color: Hud.cyan.withValues(alpha: .2)))),
      child: Row(children: [
        _navIcon(
            Icons.arrow_back,
            () => store.runTool('browser.go', {'direction': 'back'}).then(
                (_) => _screenshot())),
        _navIcon(
            Icons.arrow_forward,
            () => store.runTool('browser.go', {'direction': 'forward'}).then(
                (_) => _screenshot())),
        _navIcon(
            Icons.refresh,
            () => store.runTool('browser.go', {'direction': 'reload'}).then(
                (_) => _screenshot())),
        const SizedBox(width: 6),
        Expanded(
          child: SizedBox(
            height: 30,
            child: TextField(
              controller: address,
              onSubmitted: (value) => _open(value),
              style: const TextStyle(color: Hud.text, fontSize: 12.5),
              decoration: const InputDecoration(
                contentPadding:
                    EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                prefixIcon: Icon(Icons.lock_outline, size: 14, color: Hud.dim),
                prefixIconConstraints: BoxConstraints(minWidth: 28),
              ),
            ),
          ),
        ),
      ]),
    );
  }

  Widget _navIcon(IconData icon, VoidCallback onTap) => InkWell(
        onTap: onTap,
        child: Padding(
            padding: const EdgeInsets.all(4),
            child: Icon(icon, size: 17, color: Hud.cyan)),
      );

  Widget _view() {
    return Stack(
      fit: StackFit.expand,
      children: [
        if (preview != null)
          Image.memory(preview!,
              fit: BoxFit.cover,
              alignment: Alignment.topCenter,
              gaplessPlayback: true)
        else
          Container(
            decoration: const BoxDecoration(
              gradient: RadialGradient(
                  colors: [Color(0xFF0C2C52), Hud.bgDeep], radius: 1.2),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(Icons.public,
                    size: 54,
                    color: Hud.cyanBright,
                    shadows: Hud.glow(Hud.cyan, 14)),
                const SizedBox(height: 8),
                Text(tabs[current].title,
                    style: const TextStyle(
                        color: Colors.white,
                        fontSize: 22,
                        fontWeight: FontWeight.w700)),
                const Text('Open a page to see it here',
                    style: TextStyle(color: Hud.cyan, fontSize: 12)),
              ],
            ),
          ),
        if (loading)
          Container(
            color: Hud.bgDeep.withValues(alpha: .4),
            alignment: Alignment.center,
            child: const SizedBox(
              width: 26,
              height: 26,
              child: CircularProgressIndicator(strokeWidth: 2, color: Hud.cyan),
            ),
          ),
      ],
    );
  }
}

// ------------------------------------------------------------ quick apps

class QuickApp {
  const QuickApp(this.name, this.icon, this.color, this.url);

  final String name;
  final IconData icon;
  final Color color;
  final String url;
}

const quickApps = [
  QuickApp('Gmail', Icons.mail, Color(0xFFEA4335), 'https://mail.google.com'),
  QuickApp('YouTube', Icons.smart_display, Color(0xFFFF0033),
      'https://www.youtube.com'),
  QuickApp(
      'Discord', Icons.discord, Color(0xFF7289FF), 'https://discord.com/app'),
  QuickApp('Spotify', Icons.music_note, Color(0xFF1ED760),
      'https://open.spotify.com'),
  QuickApp('Twitch', Icons.live_tv, Color(0xFFA970FF), 'https://www.twitch.tv'),
  QuickApp(
      'Steam', Icons.sports_esports, Color(0xFFC7D5E0), 'steam://open/main'),
];

class QuickAppsPanel extends StatelessWidget {
  const QuickAppsPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    return HudPanel(
      title: 'Quick Apps',
      icon: Icons.apps,
      child: LayoutBuilder(builder: (context, constraints) {
        final tileHeight =
            ((constraints.maxHeight - 8) / 2).clamp(60, 110).toDouble();
        return GridView.count(
          crossAxisCount: 3,
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          padding: EdgeInsets.zero,
          childAspectRatio: ((constraints.maxWidth - 16) / 3) / tileHeight,
          children: [
            for (final app in quickApps)
              HudTile(
                tooltip: 'Open ${app.name}',
                onTap: () => store.runTool('computer.open_url',
                    {'url': app.url}, 'Opened ${app.name}'),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(app.icon,
                        color: app.color,
                        size: 30,
                        shadows: Hud.glow(app.color, 8)),
                    const SizedBox(height: 6),
                    Text(app.name,
                        style:
                            const TextStyle(color: Hud.text, fontSize: 12.5)),
                  ],
                ),
              ),
          ],
        );
      }),
    );
  }
}

// ------------------------------------------------------------ media

class MediaPanel extends StatelessWidget {
  const MediaPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final media = store.media;
    final current = media?['current'] as Map<String, dynamic>?;
    // Jarvis's own player first; otherwise whatever another app is playing.
    final own = media?['state'] == 'playing' || media?['state'] == 'paused';
    final np = store.nowPlaying;
    final system = !own && np?['found'] == true;
    final npPlaying = system && np?['status'] == 'Playing';
    final playing = system ? npPlaying : media?['state'] == 'playing';
    final title = system
        ? np!['title']?.toString()
        : media?['nowPlaying']?.toString() ?? current?['title']?.toString();
    final artist = system
        ? [np!['artist'], np['album']]
            .where((v) => v != null && '$v'.isNotEmpty)
            .join(' · ')
        : current?['artist']?.toString() ??
            current?['album']?.toString() ??
            (current?['kind'] == 'radio' ? 'Internet radio' : null);
    double? position;
    double? duration;
    if (system) {
      final dur = (np!['durationMs'] as num?)?.toDouble() ?? 0;
      var pos = (np['progressMs'] as num?)?.toDouble() ?? 0;
      // Run the clock between polls while the song plays.
      if (npPlaying && store.nowPlayingAt != null) {
        pos += DateTime.now().difference(store.nowPlayingAt!).inMilliseconds;
      }
      duration = dur > 0 ? dur / 1000 : null;
      position =
          duration != null ? (pos / 1000).clamp(0, duration) : pos / 1000;
    } else {
      position = (media?['elapsedSeconds'] as num?)?.toDouble() ??
          (media?['position'] as num?)?.toDouble();
      duration = (current?['duration'] as num?)?.toDouble() ??
          (media?['duration'] as num?)?.toDouble();
    }
    final trackId = system ? null : current?['id']?.toString();
    final image = system ? np!['image']?.toString() ?? '' : '';
    void act(String jarvis, String other) =>
        system ? store.nowPlayingAction(other) : store.mediaAction(jarvis);
    String time(double? s) => s == null
        ? '--:--'
        : '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).floor().toString().padLeft(2, '0')}';

    return HudPanel(
      title: 'Media Controls',
      icon: Icons.album_outlined,
      trailing: system
          ? Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: BoxDecoration(
                  border: Border.all(color: Hud.green.withValues(alpha: .6))),
              child: Text(np!['source']?.toString() ?? 'Player',
                  style: const TextStyle(color: Hud.green, fontSize: 11.5)),
            )
          : null,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AspectRatio(
            aspectRatio: 1,
            child: Container(
              decoration: BoxDecoration(
                border: Border.all(color: Hud.cyan.withValues(alpha: .4)),
                gradient: const LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [
                    Color(0xFF3B1C8C),
                    Color(0xFF0B3C7A),
                    Color(0xFF6A1FA0)
                  ],
                ),
              ),
              child: image.startsWith('https://')
                  ? Image.network(image,
                      fit: BoxFit.cover, errorBuilder: (_, __, ___) => _note())
                  : trackId != null && current?['kind'] != 'radio'
                      ? Image.network(
                          store.client.mediaArtUrl(trackId),
                          headers: store.client.apiToken.isEmpty
                              ? null
                              : {
                                  'authorization':
                                      'Bearer ${store.client.apiToken}'
                                },
                          fit: BoxFit.cover,
                          errorBuilder: (_, __, ___) => _note(),
                        )
                      : _note(),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Text('Now Playing:',
                    style: TextStyle(color: Hud.text, fontSize: 13)),
                const SizedBox(height: 4),
                Text(title ?? 'Nothing playing',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 19,
                      fontWeight: FontWeight.w700,
                      shadows: Hud.glow(Hud.cyan, 6),
                    )),
                if (artist != null)
                  Text(artist,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: Hud.text, fontSize: 14)),
                const SizedBox(height: 10),
                ClipRRect(
                  borderRadius: BorderRadius.circular(2),
                  child: LinearProgressIndicator(
                    value: position != null && duration != null && duration > 0
                        ? (position / duration).clamp(0, 1)
                        : (playing ? null : 0),
                    minHeight: 3,
                    backgroundColor: Hud.panelHi,
                    color: Hud.cyan,
                  ),
                ),
                const SizedBox(height: 4),
                Align(
                  alignment: Alignment.centerRight,
                  child: Text('${time(position)} / ${time(duration)}',
                      style: Hud.label),
                ),
                const SizedBox(height: 4),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    _control(Icons.stop, 'Stop', () => act('stop', 'stop')),
                    _control(Icons.skip_previous, 'Previous',
                        () => act('previous', 'previous')),
                    _control(
                        playing ? Icons.pause : Icons.play_arrow,
                        playing ? 'Pause' : 'Play',
                        () => act(playing ? 'pause' : 'resume',
                            playing ? 'pause' : 'play'),
                        big: true),
                    _control(
                        Icons.skip_next, 'Next', () => act('next', 'next')),
                    _control(Icons.queue_music, 'Ask Jarvis to play',
                        () => store.send('Play some music')),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _note() => Center(
        child: Icon(Icons.music_note,
            size: 56, color: Colors.white, shadows: Hud.glow(Hud.purple, 18)),
      );

  Widget _control(IconData icon, String tip, VoidCallback onTap,
          {bool big = false}) =>
      Tooltip(
        message: tip,
        child: InkWell(
          onTap: onTap,
          customBorder: const CircleBorder(),
          child: Container(
            padding: EdgeInsets.all(big ? 8 : 5),
            decoration: big
                ? BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: Hud.cyan),
                    color: Hud.cyan.withValues(alpha: .1))
                : null,
            child: Icon(icon, size: big ? 24 : 20, color: Hud.cyanBright),
          ),
        ),
      );
}

// ------------------------------------------------------------ upcoming

/// Timers, alarms and reminders, soonest first.
class UpcomingPanel extends StatelessWidget {
  const UpcomingPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final items = <({DateTime at, String text, IconData icon, Color color})>[
      for (final t in store.timers)
        if (t['state'] == 'running' &&
            DateTime.tryParse('${t['ends_at']}') != null)
          (
            at: DateTime.parse('${t['ends_at']}').toLocal(),
            text: '${t['name'] ?? 'Timer'}',
            icon: Icons.timer_outlined,
            color: Hud.amber
          ),
      for (final a in store.alarms)
        if (a['enabled'] != 0 &&
            a['enabled'] != false &&
            DateTime.tryParse('${a['fire_at']}') != null)
          (
            at: DateTime.parse('${a['fire_at']}').toLocal(),
            text: '${a['name'] ?? 'Alarm'}',
            icon: Icons.alarm,
            color: Hud.cyan
          ),
      for (final r in store.reminders)
        if (r['completed'] != 1 &&
            r['completed'] != true &&
            DateTime.tryParse('${r['fire_at']}') != null)
          (
            at: DateTime.parse('${r['fire_at']}').toLocal(),
            text: '${r['text'] ?? 'Reminder'}',
            icon: Icons.event_note,
            color: Hud.purple
          ),
    ]..sort((a, b) => a.at.compareTo(b.at));

    String when(DateTime at) {
      final left = at.difference(now);
      if (left.isNegative) return 'now';
      if (left.inMinutes < 60) {
        return 'in ${left.inMinutes}m ${left.inSeconds % 60}s';
      }
      final sameDay =
          at.year == now.year && at.month == now.month && at.day == now.day;
      return sameDay
          ? 'at ${clockTime(at)}'
          : '${at.day}/${at.month} ${clockTime(at)}';
    }

    return HudPanel(
      title: 'Upcoming',
      icon: Icons.schedule,
      trailing: IconButton(
        tooltip: 'Ask Jarvis to set a timer',
        visualDensity: VisualDensity.compact,
        onPressed: () => store.send('Set a timer for 10 minutes'),
        icon: const Icon(Icons.add_alarm, size: 18, color: Hud.dim),
      ),
      child: items.isEmpty
          ? const HudEmpty(
              'No timers, alarms or reminders.\nSay "set a timer for 10 minutes".')
          : ListView(padding: EdgeInsets.zero, children: [
              for (final item in items.take(8))
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: HudTile(
                    color: item.color,
                    child: Row(children: [
                      Icon(item.icon, size: 18, color: item.color),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(item.text,
                            overflow: TextOverflow.ellipsis,
                            style:
                                const TextStyle(color: Hud.text, fontSize: 13)),
                      ),
                      Text(when(item.at),
                          style: TextStyle(color: item.color, fontSize: 12)),
                    ]),
                  ),
                ),
            ]),
    );
  }
}

// ------------------------------------------------------------ smart home

class SmartHomePanel extends StatelessWidget {
  const SmartHomePanel({super.key, required this.store, required this.onOpen});

  final JarvisStore store;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final states = store.haStates.cast<Map<String, dynamic>>();
    Iterable<Map<String, dynamic>> domain(String d) =>
        states.where((s) => s['entity_id'].toString().startsWith('$d.'));
    final lights = domain('light').toList();
    final lightsOn = lights.where((s) => s['state'] == 'on').length;
    final climate = domain('climate').firstOrNull;
    final temperature = climate?['attributes']?['current_temperature'] ??
        domain('sensor')
            .where((s) => s['attributes']?['device_class'] == 'temperature')
            .firstOrNull?['state'];
    final alarm = domain('alarm_control_panel').firstOrNull;
    final locks = domain('lock').toList();
    final locked =
        locks.isNotEmpty && locks.every((s) => s['state'] == 'locked');
    final unavailable = states.where((s) => s['state'] == 'unavailable').length;
    final connected = states.isNotEmpty;

    Widget tile(IconData icon, String name, String value, bool on,
            VoidCallback? tap) =>
        Expanded(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: HudTile(
              active: on,
              onTap: tap,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(icon,
                      size: 28,
                      color: on ? Hud.amber : Hud.cyan,
                      shadows: on ? Hud.glow(Hud.amber, 10) : null),
                  const SizedBox(height: 4),
                  Text(name,
                      style:
                          const TextStyle(color: Colors.white, fontSize: 13)),
                  Text(value,
                      style: const TextStyle(color: Hud.text, fontSize: 12)),
                ],
              ),
            ),
          ),
        );

    return HudPanel(
      title: 'Smart Home',
      icon: Icons.house_outlined,
      trailing: InkWell(
          onTap: onOpen,
          child: const Icon(Icons.open_in_full, size: 16, color: Hud.dim)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            StatusDot(
                !connected
                    ? Hud.faint
                    : unavailable == 0
                        ? Hud.green
                        : Hud.amber,
                size: 8),
            const SizedBox(width: 8),
            Text(
              !connected
                  ? 'Home Assistant not connected'
                  : unavailable == 0
                      ? 'All Devices Online'
                      : '$unavailable devices unavailable',
              style: TextStyle(
                  color: !connected
                      ? Hud.dim
                      : unavailable == 0
                          ? Hud.green
                          : Hud.amber,
                  fontSize: 12),
            ),
          ]),
          const SizedBox(height: 8),
          Expanded(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                tile(
                    Icons.lightbulb_outline,
                    'Lights',
                    lights.isEmpty
                        ? '--'
                        : lightsOn > 0
                            ? '$lightsOn On'
                            : 'Off',
                    lightsOn > 0,
                    lights.isEmpty
                        ? null
                        : () async {
                            for (final light in lights) {
                              await store.toggleEntity(
                                  light['entity_id'].toString(), lightsOn == 0);
                            }
                          }),
                tile(
                    Icons.thermostat,
                    'Heating',
                    temperature == null ? '--' : '$temperature°C',
                    climate?['state'] == 'heat',
                    onOpen),
                tile(
                    Icons.shield_outlined,
                    'Security',
                    alarm == null
                        ? '--'
                        : alarm['state'].toString().replaceAll('_', ' '),
                    alarm?['state'].toString().startsWith('armed') ?? false,
                    onOpen),
                tile(
                    locked ? Icons.lock_outline : Icons.lock_open,
                    'Doors',
                    locks.isEmpty
                        ? '--'
                        : locked
                            ? 'Locked'
                            : 'Unlocked',
                    false,
                    onOpen),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------ activity and notifications

String clockTime(DateTime at) =>
    '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';

class ActivityPanel extends StatelessWidget {
  const ActivityPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  Widget build(BuildContext context) {
    return HudPanel(
      title: 'Activity Log',
      icon: Icons.receipt_long_outlined,
      child: store.activity.isEmpty
          ? const HudEmpty('No activity yet')
          : ListView.builder(
              padding: EdgeInsets.zero,
              itemCount: store.activity.length,
              itemBuilder: (context, i) {
                final entry = store.activity[i];
                return Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(children: [
                    StatusDot(entry.color, size: 7),
                    const SizedBox(width: 10),
                    Text(clockTime(entry.at), style: Hud.label),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Text(entry.text,
                          overflow: TextOverflow.ellipsis,
                          style:
                              const TextStyle(color: Hud.text, fontSize: 13)),
                    ),
                  ]),
                );
              },
            ),
    );
  }
}

class NotificationsPanel extends StatelessWidget {
  const NotificationsPanel({super.key, required this.store});

  final JarvisStore store;

  static String ago(String? iso) {
    final at = DateTime.tryParse(iso ?? '');
    if (at == null) return '';
    final diff = DateTime.now().difference(at.toLocal());
    if (diff.inMinutes < 1) return 'now';
    if (diff.inHours < 1) return '${diff.inMinutes}m ago';
    if (diff.inDays < 1) return '${diff.inHours}h ago';
    return '${diff.inDays}d ago';
  }

  @override
  Widget build(BuildContext context) {
    final items = store.notifications
        .where((n) => n['read'] != true && n['read'] != 1)
        .toList();
    return HudPanel(
      title: 'Notifications',
      icon: Icons.notifications_none,
      trailing: items.isEmpty
          ? null
          : HudButton(
              label: 'Clear All',
              dense: true,
              onPressed: store.clearNotifications),
      child: items.isEmpty
          ? const HudEmpty('All caught up')
          : ListView.separated(
              padding: EdgeInsets.zero,
              itemCount: items.length,
              separatorBuilder: (_, __) =>
                  Divider(height: 10, color: Hud.cyan.withValues(alpha: .12)),
              itemBuilder: (context, i) {
                final n = items[i];
                final priority = n['priority']?.toString();
                final color = priority == 'critical' || priority == 'high'
                    ? Hud.amber
                    : Hud.cyan;
                return Row(children: [
                  Icon(
                    n['source'] == 'email'
                        ? Icons.mail_outline
                        : priority == 'high'
                            ? Icons.warning_amber
                            : Icons.check_circle_outline,
                    color: color,
                    size: 22,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(n['title']?.toString() ?? '',
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                color: Colors.white,
                                fontSize: 13,
                                fontWeight: FontWeight.w500)),
                        if ((n['body']?.toString() ?? '').isNotEmpty)
                          Text(n['body'].toString(),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Hud.label),
                      ],
                    ),
                  ),
                  Text(
                      ago(n['created_at']?.toString() ??
                          n['createdAt']?.toString()),
                      style: Hud.label),
                ]);
              },
            ),
    );
  }
}
