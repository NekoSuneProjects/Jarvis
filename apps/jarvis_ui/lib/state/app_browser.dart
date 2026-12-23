import 'dart:async';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:webview_windows/webview_windows.dart';

import '../api/jarvis_client.dart';

/// The browser built into the app: a Chromium (WebView2) view on Windows.
///
/// It opens a DevTools port on 127.0.0.1 and offers it to the Core, which then
/// drives this browser for its browser tools instead of launching Chrome, so
/// every page Jarvis opens shows here, signed in as you.
class AppBrowser extends ChangeNotifier {
  AppBrowser(this.client);

  final JarvisClient client;
  final controller = WebviewController();

  static const home = 'https://www.google.com';

  bool get supported => Platform.isWindows;
  bool ready = false;
  String? error;

  /// The browser window is showing.
  bool visible = false;
  String url = '';
  String title = '';
  bool loading = false;

  /// The Core is driving this browser.
  bool attached = false;
  String? _cdpUrl;
  Timer? _attachTimer;
  bool _disposed = false;
  final _subscriptions = <StreamSubscription<dynamic>>[];

  static String get _dataFolder {
    final base = Platform.environment['LOCALAPPDATA'] ??
        Platform.environment['APPDATA'] ??
        Directory.systemTemp.path;
    return '$base\\NekoSuneJarvis\\Browser';
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  Future<void> start() async {
    if (!supported || ready) return;
    try {
      if (await WebviewController.getWebViewVersion() == null) {
        error = 'Microsoft Edge WebView2 Runtime is not installed. '
            'Get it from https://go.microsoft.com/fwlink/p/?LinkId=2124703';
        _changed();
        return;
      }
      final folder = Directory(_dataFolder)..createSync(recursive: true);
      // A stale port file from the last run must not be mistaken for this one.
      for (final f in _portFiles(folder.path)) {
        if (f.existsSync()) f.deleteSync();
      }
      await WebviewController.initializeEnvironment(
        userDataPath: folder.path,
        // Port 0 picks a free port; DevTools only listens on 127.0.0.1.
        // Without the second switch pages see navigator.webdriver and sites
        // such as Google answer with a robot check.
        additionalArguments: '--remote-debugging-port=0 '
            '--disable-blink-features=AutomationControlled',
      );
      await controller.initialize();
      await controller
          .setPopupWindowPolicy(WebviewPopupWindowPolicy.sameWindow);
      await controller.setBackgroundColor(const Color(0xFF020814));
      _subscriptions
        ..add(controller.url.listen((value) {
          url = value;
          _changed();
        }))
        ..add(controller.title.listen((value) {
          title = value;
          _changed();
        }))
        ..add(controller.loadingState.listen((value) {
          loading = value == LoadingState.loading;
          _changed();
        }));
      await controller.loadUrl(home);
      ready = true;
      _changed();
      _cdpUrl = await _readPort(folder.path);
      await attach();
      // Offer it again if the Core restarts or lets go of it.
      _attachTimer =
          Timer.periodic(const Duration(seconds: 30), (_) => attach());
    } catch (e) {
      error = 'The built-in browser could not start: $e';
      _changed();
    }
  }

  List<File> _portFiles(String folder) => [
        File('$folder\\EBWebView\\DevToolsActivePort'),
        File('$folder\\DevToolsActivePort'),
      ];

  Future<String?> _readPort(String folder) async {
    for (var i = 0; i < 40; i++) {
      for (final file in _portFiles(folder)) {
        if (file.existsSync()) {
          final port = file.readAsLinesSync().firstOrNull?.trim();
          if (port != null && int.tryParse(port) != null) {
            return 'http://127.0.0.1:$port';
          }
        }
      }
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    return null;
  }

  /// The Core can only reach this port when it runs on this computer.
  bool get _coreIsLocal {
    final host = Uri.tryParse(client.baseUrl)?.host ?? '';
    return host == '127.0.0.1' || host == 'localhost' || host == '::1';
  }

  Future<void> attach() async {
    if (_cdpUrl == null || !_coreIsLocal) return;
    try {
      final state = await client.getJson('/api/v1/browser/app');
      if (state['attached'] == true) {
        if (!attached) {
          attached = true;
          _changed();
        }
        return;
      }
      final result =
          await client.postJson('/api/v1/browser/app', {'cdpUrl': _cdpUrl});
      attached = result['attached'] == true;
    } catch (_) {
      attached = false;
    }
    _changed();
  }

  /// Shows the browser window, opening [target] first when [navigate] is set.
  Future<void> show({String? target, bool navigate = false}) async {
    visible = true;
    _changed();
    if (target != null && navigate && ready) await open(target);
  }

  void hide() {
    visible = false;
    _changed();
  }

  static String normalise(String text) {
    final value = text.trim();
    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value;
    }
    if (value.contains('.') && !value.contains(' ')) return 'https://$value';
    return 'https://www.google.com/search?q=${Uri.encodeQueryComponent(value)}';
  }

  Future<void> open(String text) async {
    if (!ready || text.trim().isEmpty) return;
    await controller.loadUrl(normalise(text));
  }

  Future<void> back() => controller.goBack();
  Future<void> forward() => controller.goForward();
  Future<void> reload() => controller.reload();

  @override
  void dispose() {
    _disposed = true;
    _attachTimer?.cancel();
    for (final s in _subscriptions) {
      s.cancel();
    }
    controller.dispose();
    super.dispose();
  }
}
