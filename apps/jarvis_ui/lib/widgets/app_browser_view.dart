import 'package:flutter/material.dart';
import 'package:webview_windows/webview_windows.dart';

import '../state/app_browser.dart';
import '../theme/hud.dart';

/// The built-in browser: address bar, back / forward / reload and the page.
class AppBrowserView extends StatefulWidget {
  const AppBrowserView({super.key, required this.browser, this.onClose});

  final AppBrowser browser;
  final VoidCallback? onClose;

  @override
  State<AppBrowserView> createState() => _AppBrowserViewState();
}

class _AppBrowserViewState extends State<AppBrowserView> {
  final address = TextEditingController();
  final focus = FocusNode();

  AppBrowser get browser => widget.browser;

  @override
  void initState() {
    super.initState();
    browser.addListener(_sync);
    _sync();
  }

  void _sync() {
    // Follow the page's address unless the user is typing a new one.
    if (!focus.hasFocus && address.text != browser.url) {
      address.text = browser.url;
    }
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    browser.removeListener(_sync);
    address.dispose();
    focus.dispose();
    super.dispose();
  }

  Widget _icon(IconData icon, String tip, VoidCallback? onTap) => IconButton(
        tooltip: tip,
        visualDensity: VisualDensity.compact,
        onPressed: onTap,
        icon: Icon(icon, size: 18, color: onTap == null ? Hud.faint : Hud.cyan),
      );

  @override
  Widget build(BuildContext context) {
    final ready = browser.ready;
    return Container(
      decoration: BoxDecoration(
        color: Hud.bgDeep,
        border: Border.all(color: Hud.cyan.withValues(alpha: .45)),
        boxShadow: [
          BoxShadow(color: Hud.cyan.withValues(alpha: .18), blurRadius: 28)
        ],
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          decoration: BoxDecoration(
            color: Hud.panel,
            border: Border(
                bottom: BorderSide(color: Hud.cyan.withValues(alpha: .3))),
          ),
          child: Row(children: [
            const Padding(
              padding: EdgeInsets.symmetric(horizontal: 6),
              child: Icon(Icons.language, size: 18, color: Hud.cyanBright),
            ),
            _icon(Icons.arrow_back, 'Back', ready ? browser.back : null),
            _icon(
                Icons.arrow_forward, 'Forward', ready ? browser.forward : null),
            _icon(browser.loading ? Icons.close : Icons.refresh, 'Reload',
                ready ? browser.reload : null),
            const SizedBox(width: 4),
            Expanded(
              child: SizedBox(
                height: 32,
                child: TextField(
                  controller: address,
                  focusNode: focus,
                  enabled: ready,
                  onSubmitted: (value) {
                    focus.unfocus();
                    browser.open(value);
                  },
                  style: const TextStyle(color: Hud.text, fontSize: 13),
                  decoration: InputDecoration(
                    hintText: 'Search Google or type an address',
                    contentPadding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                    prefixIcon: Icon(
                        browser.url.startsWith('https://')
                            ? Icons.lock_outline
                            : Icons.public,
                        size: 15,
                        color: Hud.dim),
                    prefixIconConstraints: const BoxConstraints(minWidth: 30),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 6),
            Tooltip(
              message: browser.attached
                  ? 'Jarvis is driving this browser'
                  : 'Jarvis is not connected to this browser yet',
              child: Icon(Icons.smart_toy_outlined,
                  size: 17, color: browser.attached ? Hud.green : Hud.faint),
            ),
            _icon(Icons.home_outlined, 'Home',
                ready ? () => browser.open(AppBrowser.home) : null),
            if (widget.onClose != null)
              _icon(Icons.close_fullscreen, 'Hide browser', widget.onClose),
          ]),
        ),
        if (browser.loading)
          const LinearProgressIndicator(
              minHeight: 2,
              color: Hud.cyan,
              backgroundColor: Colors.transparent),
        Expanded(child: _page()),
      ]),
    );
  }

  Widget _page() {
    if (!browser.supported) {
      return const HudEmpty(
          'The built-in browser needs Windows (WebView2). On this system Jarvis uses its own browser out of sight.');
    }
    if (browser.error != null) return HudEmpty(browser.error!);
    if (!browser.ready) {
      return const Center(
          child: CircularProgressIndicator(strokeWidth: 2, color: Hud.cyan));
    }
    return Webview(browser.controller);
  }
}
