import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../state/jarvis_store.dart';
import '../widgets/app_browser_view.dart';
import '../theme/hud.dart';
import '../widgets/arc_reactor.dart';
import '../widgets/hud_popup.dart';
import 'home.dart';
import 'pages.dart';
import 'ai_providers.dart';
import 'pc_care.dart';
import 'world.dart';
import 'news.dart';

class NavItem {
  const NavItem(this.label, this.icon);

  final String label;
  final IconData icon;
}

const navItems = [
  NavItem('Home', Icons.home_rounded),
  NavItem('World View', Icons.public),
  NavItem('Assistant', Icons.chat_bubble_outline),
  NavItem('AI Providers', Icons.psychology_outlined),
  NavItem('Voice Control', Icons.mic_none),
  NavItem('Browser & Web', Icons.language),
  NavItem('Email & Calendar', Icons.mail_outline),
  NavItem('Smart Home', Icons.house_outlined),
  NavItem('News', Icons.newspaper),
  NavItem('Media Centre', Icons.play_circle_outline),
  NavItem('System Monitor', Icons.monitor_heart_outlined),
  NavItem('PC Care', Icons.health_and_safety_outlined),
  NavItem('Games', Icons.sports_esports_outlined),
  NavItem('Devices', Icons.devices_outlined),
  NavItem('Automation', Icons.settings_suggest_outlined),
  NavItem('Integrations', Icons.extension_outlined),
  NavItem('Developer Tools', Icons.code),
  NavItem('Memory', Icons.storage_rounded),
  NavItem('Security', Icons.shield_outlined),
  NavItem('Settings', Icons.settings_outlined),
];

class JarvisShell extends StatefulWidget {
  const JarvisShell({super.key, required this.store});

  final JarvisStore store;

  @override
  State<JarvisShell> createState() => _JarvisShellState();
}

class _JarvisShellState extends State<JarvisShell> {
  int page = 0;
  bool console = false;
  bool booted = false;

  JarvisStore get store => widget.store;

  @override
  void initState() {
    super.initState();
    store.start();
    HardwareKeyboard.instance.addHandler(_onKey);
    // A short boot sequence, then a greeting window.
    Timer(const Duration(milliseconds: 1600), () {
      if (!mounted) return;
      setState(() => booted = true);
      final hour = DateTime.now().hour;
      final greeting = hour < 12
          ? 'Good morning'
          : hour < 18
              ? 'Good afternoon'
              : 'Good evening';
      store.showPopup(HudPopup(
        title: 'JARVIS online',
        body:
            '$greeting. All systems are ready. Press Ctrl+Space or tap the core to talk to me.',
        icon: Icons.auto_awesome,
        typewriter: true,
        duration: const Duration(seconds: 9),
      ));
    });
  }

  /// Ctrl+Space opens the console and Esc closes it, wherever the focus is.
  bool _onKey(KeyEvent event) {
    if (event is! KeyDownEvent) return false;
    if (event.logicalKey == LogicalKeyboardKey.space &&
        HardwareKeyboard.instance.isControlPressed) {
      setState(() => console = !console);
      return true;
    }
    if (event.logicalKey == LogicalKeyboardKey.escape && console) {
      setState(() => console = false);
      return true;
    }
    return false;
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_onKey);
    store.dispose();
    super.dispose();
  }

  void go(int index) => setState(() => page = index);

  /// Opens a page by its sidebar label.
  void goLabel(String label) =>
      go(navItems.indexWhere((item) => item.label == label));

  void openConsole() => setState(() => console = true);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: HudBackground(
        child: AnimatedBuilder(
          animation: Listenable.merge([store, store.browser]),
          builder: (context, _) => Stack(
            children: [
              Positioned.fill(
                child: AnimatedOpacity(
                  opacity: booted ? 1 : 0,
                  duration: const Duration(milliseconds: 700),
                  child: _layout(context),
                ),
              ),
              if (!booted) const Positioned.fill(child: _BootScreen()),
              // The browser pops up over any page when Jarvis browses or searches.
              if (booted &&
                  store.browser.visible &&
                  navItems[page].label != 'Browser & Web')
                Positioned(
                  left: 90,
                  right: 28,
                  top: 70,
                  bottom: 24,
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: 1),
                    duration: const Duration(milliseconds: 350),
                    curve: Curves.easeOutCubic,
                    builder: (context, t, child) => Opacity(
                      opacity: t,
                      child:
                          Transform.scale(scale: .96 + .04 * t, child: child),
                    ),
                    child: AppBrowserView(
                        browser: store.browser, onClose: store.browser.hide),
                  ),
                ),
              HudPopupLayer(store: store),
              if (console)
                Positioned.fill(
                  child: HoloConsole(
                    store: store,
                    onClose: () => setState(() => console = false),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _layout(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      final narrow = constraints.maxWidth < 1000;
      final content = _page();
      if (narrow) {
        return Column(
          children: [
            Padding(
                padding: const EdgeInsets.fromLTRB(10, 10, 10, 6),
                child: _topBar(compact: true)),
            SizedBox(
              height: 44,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                children: [
                  for (var i = 0; i < navItems.length; i++)
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: _navButton(i, dense: true),
                    ),
                ],
              ),
            ),
            Expanded(
                child:
                    Padding(padding: const EdgeInsets.all(10), child: content)),
          ],
        );
      }
      return Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          children: [
            _topBar(),
            const SizedBox(height: 12),
            Expanded(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    width: 196,
                    child: Column(
                      children: [
                        Expanded(child: _sidebar()),
                        const SizedBox(height: 12),
                        SizedBox(height: 206, child: _quickActions()),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: AnimatedSwitcher(
                      duration: const Duration(milliseconds: 350),
                      transitionBuilder: (child, animation) => FadeTransition(
                        opacity: animation,
                        child: SlideTransition(
                          position: Tween(
                                  begin: const Offset(.015, 0),
                                  end: Offset.zero)
                              .animate(animation),
                          child: child,
                        ),
                      ),
                      child: KeyedSubtree(key: ValueKey(page), child: content),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    });
  }

  Widget _page() {
    switch (navItems[page].label) {
      case 'Home':
        return HomePage(
            store: store, onOpenConsole: openConsole, onNavigate: goLabel);
      case 'World View':
        return WorldPage(store: store);
      case 'Assistant':
        return AssistantPage(store: store);
      case 'AI Providers':
        return AiProvidersPage(store: store);
      case 'Voice Control':
        return VoicePage(store: store);
      case 'Browser & Web':
        return BrowserPage(store: store);
      case 'Email & Calendar':
        return AccountsPage(store: store);
      case 'Smart Home':
        return SmartHomePage(store: store);
      case 'News':
        return NewsPage(store: store);
      case 'Media Centre':
        return MediaPage(store: store);
      case 'System Monitor':
        return MonitorPage(store: store);
      case 'PC Care':
        return PcCarePage(store: store);
      case 'Games':
        return GamesPage(store: store);
      case 'Devices':
        return DevicesPage(store: store);
      case 'Automation':
        return AutomationPage(store: store);
      case 'Integrations':
        return IntegrationsPage(store: store);
      case 'Developer Tools':
        return DeveloperPage(store: store);
      case 'Memory':
        return MemoryPage(store: store);
      case 'Security':
        return SecurityPage(store: store);
      default:
        return SettingsPage(store: store);
    }
  }

  // ------------------------------------------------------------ top bar

  Widget _topBar({bool compact = false}) {
    final online = store.online && !store.emergency;
    final statusColor = store.emergency
        ? Hud.red
        : online
            ? Hud.green
            : Hud.red;
    return SizedBox(
      height: compact ? 52 : 60,
      child: Row(
        children: [
          SizedBox(
            width: compact ? 160 : 260,
            child: CustomPaint(
              painter: HudFramePainter(highlight: true),
              child: Row(
                children: [
                  const SizedBox(width: 6),
                  SizedBox.square(
                    dimension: compact ? 40 : 50,
                    child: ArcReactor(
                        state: store.state, version: '', onTap: openConsole),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('JARVIS',
                            style: TextStyle(
                              fontSize: compact ? 18 : 24,
                              fontWeight: FontWeight.w800,
                              letterSpacing: 2,
                              color: Hud.cyanBright,
                              shadows: Hud.glow(Hud.cyan, 10),
                            )),
                        if (!compact)
                          const Text('Your AI Assistant',
                              style: TextStyle(color: Hud.text, fontSize: 12)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 12),
          _chip(
            Row(children: [
              StatusDot(statusColor),
              const SizedBox(width: 8),
              Text(
                store.emergency
                    ? 'Emergency Stop'
                    : online
                        ? 'System Online'
                        : 'System Offline',
                style:
                    TextStyle(color: statusColor, fontWeight: FontWeight.w600),
              ),
            ]),
          ),
          if (!compact) ...[
            const SizedBox(width: 8),
            Expanded(
              child: _chip(
                Text(
                  store.statusLine,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: Hud.text),
                ),
              ),
            ),
          ] else
            const Spacer(),
          const SizedBox(width: 12),
          if (!compact) const _Clock(),
          const SizedBox(width: 8),
          _iconButton(
            Icons.notifications_none,
            'Notifications',
            () => go(0),
            badge: store.unread,
          ),
          _iconButton(
              Icons.forum_outlined, 'Talk to Jarvis (Ctrl+Space)', openConsole),
          _iconButton(
              Icons.settings_outlined, 'Settings', () => goLabel('Settings')),
        ],
      ),
    );
  }

  Widget _chip(Widget child) => CustomPaint(
        painter: HudFramePainter(cut: 8),
        child: Container(
          height: 40,
          alignment: Alignment.centerLeft,
          padding: const EdgeInsets.symmetric(horizontal: 14),
          child: child,
        ),
      );

  Widget _iconButton(IconData icon, String tip, VoidCallback onTap,
      {int badge = 0}) {
    return Padding(
      padding: const EdgeInsets.only(left: 6),
      child: HudTile(
        tooltip: tip,
        onTap: onTap,
        child: SizedBox(
          width: 28,
          height: 28,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Center(child: Icon(icon, color: Hud.cyan, size: 22)),
              if (badge > 0)
                Positioned(
                  right: -4,
                  top: -4,
                  child: Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                    decoration: BoxDecoration(
                        color: Hud.red, borderRadius: BorderRadius.circular(8)),
                    child: Text('$badge',
                        style:
                            const TextStyle(fontSize: 10, color: Colors.white)),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  // ------------------------------------------------------------ sidebar

  Widget _sidebar() {
    return CustomPaint(
      painter: HudFramePainter(),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
        child: ListView(
          children: [
            for (var i = 0; i < navItems.length; i++)
              Padding(
                  padding: const EdgeInsets.only(bottom: 2),
                  child: _navButton(i)),
          ],
        ),
      ),
    );
  }

  Widget _navButton(int index, {bool dense = false}) {
    final item = navItems[index];
    final active = index == page;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: () => go(index),
        hoverColor: Hud.cyan.withValues(alpha: .08),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          padding:
              EdgeInsets.symmetric(horizontal: 12, vertical: dense ? 8 : 9),
          decoration: BoxDecoration(
            gradient: active
                ? LinearGradient(colors: [
                    Hud.blue.withValues(alpha: .45),
                    Hud.cyan.withValues(alpha: .08)
                  ])
                : null,
            border: Border.all(
                color: active
                    ? Hud.cyan.withValues(alpha: .8)
                    : Colors.transparent),
            boxShadow: active
                ? [
                    BoxShadow(
                        color: Hud.cyan.withValues(alpha: .25), blurRadius: 12)
                  ]
                : null,
          ),
          child: Row(
            mainAxisSize: dense ? MainAxisSize.min : MainAxisSize.max,
            children: [
              Icon(item.icon,
                  size: 20, color: active ? Colors.white : Hud.cyan),
              const SizedBox(width: 12),
              Text(
                item.label,
                style: TextStyle(
                  color: active ? Colors.white : Hud.text,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                  fontSize: 14,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _quickActions() {
    Widget action(IconData icon, String label, VoidCallback onTap) => InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(children: [
              Icon(icon, size: 16, color: Hud.cyan),
              const SizedBox(width: 10),
              Text(label,
                  style: const TextStyle(color: Hud.text, fontSize: 12.5)),
            ]),
          ),
        );
    return HudPanel(
      title: 'Quick Actions',
      child: ListView(
        padding: EdgeInsets.zero,
        children: [
          action(Icons.public, 'World View', () => goLabel('World View')),
          action(Icons.language, 'Open Browser', () => store.browser.show()),
          action(
              Icons.mail_outline,
              'Check Emails',
              () => store
                  .send('Check my emails')
                  .then((_) => goLabel('Assistant'))),
          action(Icons.music_note_outlined, 'Play Music',
              () => store.mediaAction('resume')),
          action(
              Icons.auto_mode, 'Run Automation', () => goLabel('Automation')),
        ],
      ),
    );
  }
}

class _Clock extends StatefulWidget {
  const _Clock();

  @override
  State<_Clock> createState() => _ClockState();
}

class _ClockState extends State<_Clock> {
  late Timer timer;
  DateTime now = DateTime.now();

  @override
  void initState() {
    super.initState();
    timer = Timer.periodic(const Duration(seconds: 1),
        (_) => setState(() => now = DateTime.now()));
  }

  @override
  void dispose() {
    timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    String two(int n) => n.toString().padLeft(2, '0');
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec'
    ];
    return CustomPaint(
      painter: HudFramePainter(cut: 10),
      child: Container(
        height: 52,
        padding: const EdgeInsets.symmetric(horizontal: 22),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text('${two(now.hour)}:${two(now.minute)}:${two(now.second)}',
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 1.5,
                  color: Colors.white,
                  shadows: Hud.glow(Hud.cyan, 6),
                  fontFeatures: const [FontFeature.tabularFigures()],
                )),
            Text('${now.day} ${months[now.month - 1]} ${now.year}',
                style: const TextStyle(color: Hud.text, fontSize: 11)),
          ],
        ),
      ),
    );
  }
}

class _BootScreen extends StatefulWidget {
  const _BootScreen();

  @override
  State<_BootScreen> createState() => _BootScreenState();
}

class _BootScreenState extends State<_BootScreen> {
  static const lines = [
    'Initialising neural interface...',
    'Loading assistant core...',
    'Establishing secure link...',
    'Calibrating holographic display...',
    'All systems nominal.',
  ];
  int shown = 0;
  late Timer timer;

  @override
  void initState() {
    super.initState();
    timer = Timer.periodic(const Duration(milliseconds: 280), (t) {
      if (shown < lines.length) setState(() => shown++);
    });
  }

  @override
  void dispose() {
    timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const SizedBox(
              width: 280,
              height: 280,
              child: ArcReactor(state: JarvisState.thinking)),
          const SizedBox(height: 10),
          for (var i = 0; i < shown; i++)
            Text(lines[i],
                style: TextStyle(
                  color: i == lines.length - 1 ? Hud.green : Hud.dim,
                  fontFamily: 'monospace',
                  fontSize: 12,
                )),
        ],
      ),
    );
  }
}
