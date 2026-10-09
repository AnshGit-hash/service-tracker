// Helpers for the batch-2 QA run. Talks to the fault proxy (tests/mobile/faultproxy.mjs):
// app traffic on :3200, control on :3201. Local throwaway stack only.
import 'dart:convert';
import 'dart:io';

const proxyBase = 'http://127.0.0.1:3200';
const controlBase = 'http://127.0.0.1:3201';

Future<dynamic> control(String path) async {
  final c = HttpClient();
  try {
    final req = await c.getUrl(Uri.parse('$controlBase$path'));
    final res = await req.close();
    final body = await utf8.decodeStream(res);
    return body.isEmpty ? null : jsonDecode(body);
  } finally {
    c.close(force: true);
  }
}

Future<void> setMode(String m) => control('/mode?m=$m');
Future<List<Map<String, dynamic>>> proxyLog() async => ((await control('/log')) as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
Future<void> clearLog() => control('/clearlog');
Future<Map<String, dynamic>> jobsInfo() async => Map<String, dynamic>.from(await control('/jobs') as Map);
Future<String?> latestOtp(String phone) async => ((await control('/otp?phone=$phone')) as Map)['otp'] as String?;
