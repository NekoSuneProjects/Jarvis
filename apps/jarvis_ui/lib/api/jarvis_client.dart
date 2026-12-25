import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';

class JarvisReply {
  const JarvisReply({
    required this.content,
    this.conversationId,
    this.trace = const [],
  });

  final String content;
  final String? conversationId;
  final List<dynamic> trace;
}

/// An error from the Core, with its HTTP status and any approval it asked for.
class JarvisException implements Exception {
  JarvisException(this.status, this.message, {this.approval});

  final int status;
  final String message;
  final Map<String, dynamic>? approval;

  @override
  String toString() => message;
}

class JarvisClient {
  JarvisClient({
    required this.baseUrl,
    this.apiToken = '',
  });

  String baseUrl;
  String apiToken;
  String? conversationId;

  Map<String, String> get _headers => {
        if (apiToken.isNotEmpty) 'authorization': 'Bearer $apiToken',
      };

  Map<String, String> get _jsonHeaders => {
        'content-type': 'application/json',
        ..._headers,
      };

  Uri _uri(String path) => Uri.parse('$baseUrl$path');

  // ------------------------------------------------------------ generic calls

  Future<Map<String, dynamic>> getJson(String path) async =>
      _json(await http.get(_uri(path), headers: _headers));

  Future<Map<String, dynamic>> postJson(String path, [Object? body]) async =>
      _json(await http.post(
        _uri(path),
        headers: _jsonHeaders,
        body: jsonEncode(body ?? {}),
      ));

  Future<Map<String, dynamic>> deleteJson(String path) async =>
      _json(await http.delete(_uri(path), headers: _headers));

  Future<List<dynamic>> _list(String path, String key) async =>
      (await getJson(path))[key] as List<dynamic>? ?? [];

  // ------------------------------------------------------------ status

  Future<Map<String, dynamic>> health() => getJson('/health');

  Future<Map<String, dynamic>> monitorLive() => getJson('/api/v1/monitor/live');

  Future<List<dynamic>> monitorHistory(String metric,
      {double hours = 1, int points = 60}) async {
    final json = await getJson(
        '/api/v1/monitor/history?metric=$metric&hours=$hours&points=$points');
    return json['series'] as List<dynamic>? ?? [];
  }

  Future<List<dynamic>> audit({int limit = 30}) =>
      _list('/api/v1/audit?limit=$limit', 'entries');

  Future<Map<String, dynamic>> aiProviders() => getJson('/api/v1/ai/providers');

  Future<Map<String, dynamic>> voice() => getJson('/api/v1/voice');

  // ------------------------------------------------------------ AI profiles

  /// {active, model, profiles, presets}
  Future<Map<String, dynamic>> aiProfiles() => getJson('/api/v1/ai/profiles');

  Future<Map<String, dynamic>> saveAiProfile(Map<String, dynamic> profile) =>
      postJson('/api/v1/ai/profiles', profile);

  Future<Map<String, dynamic>> deleteAiProfile(String id) =>
      deleteJson('/api/v1/ai/profiles/${Uri.encodeComponent(id)}');

  Future<Map<String, dynamic>> activateAiProfile(String id) =>
      postJson('/api/v1/ai/profiles/${Uri.encodeComponent(id)}/activate');

  /// Tests a saved profile ({id}) or unsaved settings.
  Future<Map<String, dynamic>> testAiProfile(
          Map<String, dynamic> input) async =>
      (await postJson('/api/v1/ai/profiles/test', input))['result']
          as Map<String, dynamic>;

  Future<List<dynamic>> aiProfileModels(Map<String, dynamic> input) async =>
      (await postJson('/api/v1/ai/profiles/models', input))['models']
          as List<dynamic>? ??
      [];

  // ------------------------------------------------------------ local satellite

  Future<Map<String, dynamic>> localSatellite() =>
      getJson('/api/v1/voice/satellite/local');

  /// [action] is start, stop or restart.
  Future<Map<String, dynamic>> localSatelliteAction(String action) =>
      postJson('/api/v1/voice/satellite/local/$action');

  /// The microphones "Hey Jarvis" can listen to, and the chosen one (null: Windows default).
  Future<Map<String, dynamic>> satelliteMicrophones() =>
      getJson('/api/v1/voice/satellite/local/microphones');

  Future<Map<String, dynamic>> setSatelliteMicrophone(int? device) =>
      postJson('/api/v1/voice/satellite/local/microphone', {'device': device});

  /// Speech recognition models for "Hey Jarvis" here, and the chosen one.
  Future<Map<String, dynamic>> satelliteSpeechModels() =>
      getJson('/api/v1/voice/satellite/local/speech-models');

  Future<Map<String, dynamic>> setSatelliteSpeechModel(String model) =>
      postJson('/api/v1/voice/satellite/local/speech-model', {'model': model});

  Future<Map<String, dynamic>> streamingStatus() =>
      getJson('/api/v1/streaming/status');

  Future<Map<String, dynamic>> saveStreamingSettings(
          Map<String, dynamic> body) =>
      postJson('/api/v1/streaming/settings', body);

  Future<Map<String, dynamic>> setSatelliteSpeechAccel(String accel) =>
      postJson('/api/v1/voice/satellite/local/speech-accel', {'accel': accel});

  Future<Map<String, dynamic>> securityStatus() =>
      getJson('/api/v1/security/status');

  Future<void> emergencyStop() =>
      postJson('/api/v1/security/emergency-stop', {'reason': 'Dashboard'});

  Future<void> resume() => postJson('/api/v1/security/resume');

  // ------------------------------------------------------------ integrations

  Future<List<dynamic>> integrations() =>
      _list('/api/v1/integrations', 'integrations');

  Future<Map<String, dynamic>> reconnectIntegration(String id) =>
      postJson('/api/v1/integrations/$id/reconnect');

  Future<Map<String, dynamic>> testIntegration(String id) =>
      postJson('/api/v1/integrations/$id/test');

  Future<List<dynamic>> integrationLogs(String id, {int limit = 20}) =>
      _list('/api/v1/integrations/$id/logs?limit=$limit', 'logs');

  Future<List<dynamic>> accounts() => _list('/api/v1/oauth', 'providers');

  /// Opens the sign-in page in the browser of the computer running the Core.
  Future<Map<String, dynamic>> connectAccount(String id) =>
      postJson('/api/v1/oauth/$id/start', {'open': true});

  Future<void> disconnectAccount(String id) => deleteJson('/api/v1/oauth/$id');

  // ------------------------------------------------------------ media

  Future<Map<String, dynamic>> mediaStatus() => getJson('/api/v1/media/status');

  /// What any app on the Core's computer is playing (Spotify, a browser...).
  Future<Map<String, dynamic>> nowPlaying() =>
      getJson('/api/v1/media/now-playing');

  /// play, pause, toggle, next, previous or stop, sent to that app.
  Future<Map<String, dynamic>> nowPlayingAction(String action) =>
      postJson('/api/v1/media/now-playing/$action');

  /// [action] is `pause`, `resume`, `stop`, `next` or `previous`.
  Future<Map<String, dynamic>> mediaAction(String action) =>
      postJson('/api/v1/media/$action');

  Future<List<dynamic>> mediaQueue() async {
    final json = await getJson('/api/v1/media/queue');
    return json['queue'] as List<dynamic>? ??
        json['tracks'] as List<dynamic>? ??
        [];
  }

  String mediaArtUrl(String trackId) =>
      '$baseUrl/api/v1/media/tracks/$trackId/art';

  // ------------------------------------------------------------ assistant data

  Future<List<dynamic>> timers() => _list('/api/v1/timers', 'timers');
  Future<List<dynamic>> alarms() => _list('/api/v1/alarms', 'alarms');
  Future<List<dynamic>> reminders() => _list('/api/v1/reminders', 'reminders');
  Future<List<dynamic>> devices() => _list('/api/v1/devices', 'devices');
  Future<List<dynamic>> approvals() => _list('/api/v1/approvals', 'approvals');
  Future<List<dynamic>> routines() => _list('/api/v1/routines', 'routines');
  Future<List<dynamic>> memories() => _list('/api/v1/memories', 'memories');
  Future<List<dynamic>> notes() => _list('/api/v1/notes', 'notes');
  Future<List<dynamic>> tools() => _list('/api/v1/tools', 'tools');
  Future<List<dynamic>> permissionProfiles() =>
      _list('/api/v1/permissions/profiles', 'profiles');

  Future<List<dynamic>> notifications({bool unreadOnly = false}) =>
      _list('/api/v1/notifications?unreadOnly=$unreadOnly', 'notifications');

  Future<void> markNotificationRead(int id, bool read) async {
    _json(await http.patch(
      _uri('/api/v1/notifications/$id'),
      headers: _jsonHeaders,
      body: jsonEncode({'read': read}),
    ));
  }

  Future<void> readAllNotifications() =>
      postJson('/api/v1/notifications/read-all');

  Future<void> runRoutine(dynamic id) => postJson('/api/v1/routines/$id/run');

  Future<void> deleteMemory(dynamic id) => deleteJson('/api/v1/memories/$id');

  Future<void> applyProfile(String name) =>
      postJson('/api/v1/permissions/profiles/$name/apply');

  /// [decision] is `once`, `always` or `deny`.
  Future<Map<String, dynamic>> resolveApproval(String id, String decision) =>
      postJson('/api/v1/approvals/$id', {'decision': decision});

  Future<List<dynamic>> homeAssistantStates() async {
    final response = await http.get(_uri('/api/v1/home-assistant/states'),
        headers: _headers);
    if (response.statusCode == 503) return [];
    final body = jsonDecode(_check(response).body);
    return body is List ? body : (body['states'] as List<dynamic>? ?? []);
  }

  Future<void> homeAssistantSet(String entityId, bool on) => postJson(
      '/api/v1/home-assistant/entity',
      {'entityId': entityId, 'action': on ? 'on' : 'off'});

  /// Runs a tool. An "ask" tool throws a [JarvisException] carrying the approval.
  Future<dynamic> runTool(String name, [Map<String, dynamic>? input]) async {
    final json =
        await postJson('/api/v1/tools/$name/execute', {'input': input ?? {}});
    return json['result'];
  }

  /// Says [text] out loud on the voice satellites (this computer's speaker included).
  /// /api/v1/voice/speak returns the audio itself, which this app does not play.
  Future<void> speak(String text) =>
      postJson('/api/v1/announce', {'text': text});

  /// Raw bytes and their content type from the Core (sounds), or null when missing.
  Future<(Uint8List, String)?> getBytes(String path) async {
    final response = await http.get(_uri(path), headers: _headers);
    if (response.statusCode != 200) return null;
    return (response.bodyBytes, response.headers['content-type'] ?? '');
  }

  /// [text] spoken in Jarvis's voice, as audio for this app to play (no satellite needed).
  /// [cache] keeps the audio on the Core for lines that repeat, such as the welcome.
  Future<(Uint8List, String)?> speechAudio(String text,
      {bool cache = false}) async {
    final response = await http.post(_uri('/api/v1/voice/speak'),
        headers: _jsonHeaders,
        body: jsonEncode({'text': text, if (cache) 'cache': true}));
    if (response.statusCode != 200) return null;
    return (response.bodyBytes, response.headers['content-type'] ?? '');
  }

  Future<Uint8List?> browserPreview() async {
    final response =
        await http.get(_uri('/api/v1/browser/preview.png'), headers: _headers);
    if (response.statusCode != 200) return null;
    return response.bodyBytes;
  }

  // ------------------------------------------------------------ chat

  Future<JarvisReply> chat(String message) async {
    final json = await postJson('/api/v1/chat', {
      'message': message,
      if (conversationId != null) 'conversationId': conversationId,
    });
    conversationId = json['conversationId']?.toString() ?? conversationId;
    return JarvisReply(
      content: (json['content'] ?? '').toString(),
      conversationId: conversationId,
      trace: json['trace'] as List<dynamic>? ?? const [],
    );
  }

  void newConversation() {
    conversationId = null;
  }

  WebSocketChannel events() {
    final httpUri = Uri.parse(baseUrl);
    final wsUri = httpUri.replace(
      scheme: httpUri.scheme == 'https' ? 'wss' : 'ws',
      path: '/api/v1/events',
      queryParameters: apiToken.isEmpty ? null : {'token': apiToken},
    );
    return WebSocketChannel.connect(wsUri);
  }

  http.Response _check(http.Response response) {
    if (response.statusCode < 200 || response.statusCode >= 300) {
      String message = 'Jarvis HTTP ${response.statusCode}';
      Map<String, dynamic>? approval;
      try {
        final body = jsonDecode(response.body);
        if (body is Map<String, dynamic>) {
          // Fastify puts the real reason in "message" and only the status name in "error".
          final generic = body['statusCode'] != null && body['message'] != null;
          message = (generic
                  ? body['message']
                  : (body['error'] ?? body['message'] ?? message))
              .toString();
          approval = body['approval'] as Map<String, dynamic>?;
        }
      } catch (_) {
        if (response.body.isNotEmpty) message = '$message: ${response.body}';
      }
      throw JarvisException(response.statusCode, message, approval: approval);
    }
    return response;
  }

  Map<String, dynamic> _json(http.Response response) {
    _check(response);
    if (response.body.isEmpty) return {};
    final body = jsonDecode(response.body);
    return body is Map<String, dynamic> ? body : {'data': body};
  }
}
