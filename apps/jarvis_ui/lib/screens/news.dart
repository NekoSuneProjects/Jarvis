import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

/// Latest news from real feeds (Google News for the chosen region plus its
/// own outlets): pick a region and a topic, or search, then open or read aloud.
class NewsPage extends StatefulWidget {
  const NewsPage({super.key, required this.store});

  final JarvisStore store;

  @override
  State<NewsPage> createState() => _NewsPageState();
}

class _NewsPageState extends State<NewsPage> {
  JarvisStore get store => widget.store;
  List regions = [];
  List<String> topics = [];
  String? region;
  String topic = 'general';
  String? query;
  String range = 'week';
  Map<String, dynamic>? result;
  String? error;
  bool loading = false;
  final search = TextEditingController();

  static const topicNames = {
    'general': 'Top stories',
    'world': 'World',
    'nation': 'National',
    'business': 'Business',
    'technology': 'Technology',
    'science': 'Science',
    'health': 'Health',
    'sports': 'Sport',
    'entertainment': 'Entertainment',
    'gaming': 'Gaming',
  };

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    try {
      final r = await store.client.getJson('/api/v1/news/regions');
      regions = (r['regions'] as List?) ?? [];
      topics = [for (final t in (r['topics'] as List?) ?? []) '$t'];
      region = '${r['region']}';
    } catch (e) {
      error = '$e';
    }
    await _load();
  }

  Future<void> _load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final params = <String, String>{
        if (region != null) 'region': region!,
        'limit': '30',
        if (query != null) ...{'q': query!, 'range': range} else 'topic': topic,
      };
      final qs = params.entries
          .map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value)}')
          .join('&');
      result = await store.client.getJson('/api/v1/news?$qs');
    } catch (e) {
      error = '$e';
      result = null;
    }
    if (mounted) setState(() => loading = false);
  }

  Future<void> _setRegion(String? id) async {
    if (id == null) return;
    setState(() => region = id);
    try {
      await store.client.postJson('/api/v1/news/region', {'region': id});
    } catch (e) {
      store.showPopup(
          HudPopup(title: 'News region', body: '$e', color: Hud.red));
    }
    _load();
  }

  void _pickTopic(String t) {
    query = null;
    search.clear();
    topic = t;
    _load();
  }

  void _search() {
    final text = search.text.trim();
    query = text.isEmpty ? null : text;
    _load();
  }

  Future<void> _readAloud() async {
    final input = <String, dynamic>{
      'topic': query == null ? topic : 'general',
      'limit': 5,
      if (region != null) 'region': region
    };
    final r =
        await store.runTool('news.read_aloud', input, 'Reading the news aloud');
    if (r is Map) {
      store.showPopup(HudPopup(
          title: 'Reading the news',
          body: '${r['spoken'] ?? ''}',
          icon: Icons.record_voice_over,
          color: Hud.green));
    }
  }

  String _ago(String? iso) {
    final at = iso == null ? null : DateTime.tryParse(iso);
    if (at == null) return '';
    final d = DateTime.now().difference(at.toLocal());
    if (d.inMinutes < 60) return '${d.inMinutes.clamp(1, 59)} min ago';
    if (d.inHours < 24) return '${d.inHours} h ago';
    return '${d.inDays} d ago';
  }

  @override
  Widget build(BuildContext context) {
    final stories = (result?['stories'] as List?) ?? [];
    final failed = (result?['failedFeeds'] as List?) ?? [];
    return ListView(children: [
      HudPanel(
        title: 'News',
        icon: Icons.newspaper,
        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
          if (loading)
            const SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(strokeWidth: 2)),
          IconButton(
              onPressed: loading ? null : _load,
              tooltip: 'Refresh',
              icon: const Icon(Icons.refresh, color: Hud.cyan, size: 18)),
        ]),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Wrap(
              spacing: 10,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                const Text('Region',
                    style: TextStyle(color: Hud.dim, fontSize: 12)),
                DropdownButton<String>(
                  value: regions.any((r) => r['id'] == region) ? region : null,
                  dropdownColor: Hud.panel,
                  style: const TextStyle(color: Hud.text, fontSize: 13),
                  hint: const Text('Region', style: TextStyle(color: Hud.dim)),
                  items: [
                    for (final r in regions)
                      DropdownMenuItem(
                          value: '${r['id']}', child: Text('${r['name']}'))
                  ],
                  onChanged: _setRegion,
                ),
                HudButton(
                    label: 'Read aloud',
                    icon: Icons.record_voice_over,
                    dense: true,
                    onPressed: _readAloud),
              ]),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final t in topics)
              ChoiceChip(
                label: Text(topicNames[t] ?? t),
                selected: query == null && topic == t,
                onSelected: (_) => _pickTopic(t),
              ),
          ]),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: TextField(
                controller: search,
                style: const TextStyle(color: Hud.text),
                decoration: const InputDecoration(
                    isDense: true,
                    hintText: 'Search the news, e.g. AI, Bon Jovi, the budget'),
                onSubmitted: (_) => _search(),
              ),
            ),
            const SizedBox(width: 6),
            DropdownButton<String>(
              value: range,
              dropdownColor: Hud.panel,
              style: const TextStyle(color: Hud.text, fontSize: 12),
              items: const [
                DropdownMenuItem(value: 'day', child: Text('Today')),
                DropdownMenuItem(value: 'week', child: Text('This week')),
                DropdownMenuItem(value: 'month', child: Text('This month')),
              ],
              onChanged: (v) => setState(() => range = v ?? range),
            ),
            const SizedBox(width: 6),
            HudButton(
                label: 'Search',
                icon: Icons.search,
                dense: true,
                onPressed: _search),
          ]),
          const SizedBox(height: 6),
          Text(
              query != null
                  ? 'News about "$query"${result?['region'] != null ? ' · ${result!['region']}' : ''}'
                  : '${topicNames[topic] ?? topic}${result?['region'] != null ? ' · ${result!['region']}' : ''}',
              style: Hud.label),
          const Text(
              'You can also say "Hey Jarvis, what\'s the UK news?", then "tell me about AI" or "read them".',
              style: TextStyle(color: Hud.dim, fontSize: 11)),
        ]),
      ),
      const SizedBox(height: 12),
      if (error != null)
        HudPanel(
            color: Hud.red,
            child: Text(error!, style: const TextStyle(color: Hud.red)))
      else if (!loading && stories.isEmpty)
        const HudEmpty('No stories found.')
      else
        HudPanel(
          title: 'Stories',
          icon: Icons.article_outlined,
          trailing: Text(
              '${stories.length}${failed.isNotEmpty ? ' · ${failed.length} feed(s) did not load' : ''}',
              style: const TextStyle(color: Hud.dim, fontSize: 11)),
          child: Column(children: [
            for (final s in stories)
              InkWell(
                onTap: () =>
                    store.browser.show(target: '${s['url']}', navigate: true),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 7),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${s['title']}',
                            style: const TextStyle(
                                color: Hud.text,
                                fontSize: 14,
                                fontWeight: FontWeight.w500)),
                        const SizedBox(height: 2),
                        Text(
                            [
                              '${s['source']}',
                              _ago(s['publishedAt'] as String?),
                              if (((s['alsoReportedBy'] as List?) ?? [])
                                  .isNotEmpty)
                                'also ${(s['alsoReportedBy'] as List).take(3).join(', ')}',
                            ].where((x) => x.isNotEmpty).join(' · '),
                            style:
                                const TextStyle(color: Hud.cyan, fontSize: 11)),
                        if (s['summary'] != null &&
                            '${s['summary']}'.trim().isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 3),
                            child: Text('${s['summary']}',
                                maxLines: 3,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    color: Hud.dim, fontSize: 12)),
                          ),
                      ]),
                ),
              ),
          ]),
        ),
    ]);
  }
}
