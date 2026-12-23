import 'package:flutter_test/flutter_test.dart';
import 'package:nekosune_jarvis_ui/widgets/gauges.dart';

void main() {
  test('formats network rates and uptime', () {
    expect(formatRate(512), '512 B/s');
    expect(formatRate(2048), '2.0 KB/s');
    expect(formatRate(3 * 1024 * 1024), '3.0 MB/s');
    expect(formatUptime(90061), '1d 1h 1m');
    expect(formatUptime(null), '--');
  });
}
