import 'package:flutter/material.dart';

import 'api/jarvis_client.dart';
import 'screens/boot.dart';
import 'screens/shell.dart';
import 'state/jarvis_store.dart';
import 'theme/hud.dart';

void main() {
  runApp(const JarvisApp());
}

class JarvisApp extends StatefulWidget {
  const JarvisApp({super.key});

  @override
  State<JarvisApp> createState() => _JarvisAppState();
}

class _JarvisAppState extends State<JarvisApp> {
  static const baseUrl = String.fromEnvironment(
    'JARVIS_BASE_URL',
    defaultValue: 'http://127.0.0.1:3000',
  );
  static const apiToken = String.fromEnvironment(
    'JARVIS_API_TOKEN',
    defaultValue: '',
  );

  final store = JarvisStore(JarvisClient(baseUrl: baseUrl, apiToken: apiToken));

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'JARVIS',
      theme: Hud.theme(),
      home: BootGate(store: store, child: JarvisShell(store: store)),
    );
  }
}
