import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../state/jarvis_store.dart';
import '../theme/hud.dart';

const _small = TextStyle(color: Hud.dim, fontSize: 11);
const _body = TextStyle(color: Hud.text, fontSize: 13);

InputDecoration _field(String label, {String? hint}) => InputDecoration(
      labelText: label,
      hintText: hint,
      isDense: true,
      labelStyle: const TextStyle(color: Hud.dim, fontSize: 12),
      hintStyle: const TextStyle(color: Hud.faint, fontSize: 12),
    );

String _error(Object e) => e.toString().replaceFirst('Exception: ', '');

String _when(String iso) {
  final t = DateTime.tryParse(iso)?.toLocal();
  if (t == null) return iso;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  String two(int n) => n.toString().padLeft(2, '0');
  return '${days[t.weekday - 1]} ${t.day}/${t.month} ${two(t.hour)}:${two(t.minute)}';
}

// ------------------------------------------------------------ email (IMAP / SMTP)

class MailAccountsPanel extends StatefulWidget {
  const MailAccountsPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  State<MailAccountsPanel> createState() => _MailAccountsPanelState();
}

class _MailAccountsPanelState extends State<MailAccountsPanel> {
  JarvisStore get store => widget.store;
  List<dynamic> accounts = [];
  Map<String, dynamic> presets = {};
  final results = <String, String>{};
  bool adding = false;
  bool saving = false;
  String provider = 'gmail';
  final email = TextEditingController();
  final label = TextEditingController();
  final username = TextEditingController();
  final password = TextEditingController();
  final fromName = TextEditingController();
  final imapHost = TextEditingController();
  final imapPort = TextEditingController(text: '993');
  final smtpHost = TextEditingController();
  final smtpPort = TextEditingController(text: '587');
  bool imapSecure = true;
  bool smtpSecure = false;
  bool finding = false;
  String? found;
  String lastLookup = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in [email, label, username, password, fromName, imapHost, imapPort, smtpHost, smtpPort]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final a = await store.client.getJson('/api/v1/mail/accounts');
      final p = await store.client.getJson('/api/v1/mail/presets');
      accounts = (a['accounts'] as List?) ?? [];
      presets = (p['presets'] as Map?)?.cast<String, dynamic>() ?? {};
    } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _save() async {
    setState(() => saving = true);
    final custom = provider == 'custom' || provider == 'smtp-only';
    try {
      final r = await store.client.postJson('/api/v1/mail/accounts', {
        'provider': provider,
        'email': email.text.trim(),
        'label': label.text.trim(),
        'username': username.text.trim(),
        'fromName': fromName.text.trim(),
        'password': password.text,
        if (custom && provider != 'smtp-only')
          'imap': {
            'host': imapHost.text.trim(),
            'port': int.tryParse(imapPort.text) ?? 993,
            'secure': imapSecure,
          },
        if (custom)
          'smtp': {
            'host': smtpHost.text.trim(),
            'port': int.tryParse(smtpPort.text) ?? 587,
            'secure': smtpSecure,
          },
      });
      password.clear();
      final test = (r['test'] as Map?) ?? {};
      store.showPopup(HudPopup(
        title: 'Mail account saved',
        body: [
          if (test['imap'] != null) 'Reading (IMAP): ${test['imap']}',
          if (test['smtp'] != null) 'Sending (SMTP): ${test['smtp']}',
        ].join('\n'),
        icon: Icons.mark_email_read_outlined,
        color: test.values.any((v) => v.toString().startsWith('failed')) ? Hud.amber : Hud.green,
        duration: const Duration(seconds: 12),
      ));
      adding = false;
      await _load();
    } catch (e) {
      store.showPopup(HudPopup(title: 'Mail account', body: _error(e), color: Hud.red, icon: Icons.error_outline));
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  /// Looks up the IMAP / SMTP settings for the address, like Thunderbird does.
  Future<void> _autofill() async {
    final address = email.text.trim();
    if (!address.contains('@') || finding) return;
    lastLookup = address;
    setState(() {
      finding = true;
      found = 'Looking up the mail settings for ${address.split('@').last}...';
    });
    try {
      final r = await store.client.postJson('/api/v1/mail/autoconfig', {'email': address});
      final imap = r['imap'] as Map?;
      final smtp = r['smtp'] as Map?;
      final from = {
        'preset': 'built-in settings',
        'provider': 'your provider\'s own setup file',
        'ispdb': 'the Thunderbird database',
        'mx': 'where your mail is hosted',
        'srv': 'your domain\'s DNS records',
        'guess': 'trying the usual server names',
      }[r['source']] ?? r['source'];
      if (r['source'] == 'preset' && presets.containsKey(r['provider'])) {
        provider = r['provider'].toString();
      } else {
        provider = imap == null ? 'smtp-only' : 'custom';
        if (imap != null) {
          imapHost.text = '${imap['host']}';
          imapPort.text = '${imap['port']}';
          imapSecure = imap['secure'] == true;
        }
        if (smtp != null) {
          smtpHost.text = '${smtp['host']}';
          smtpPort.text = '${smtp['port']}';
          smtpSecure = smtp['secure'] == true;
        }
      }
      final user = '${r['username'] ?? ''}';
      username.text = user.toLowerCase() == address.toLowerCase() ? '' : user;
      if (label.text.trim().isEmpty && r['displayName'] != null) label.text = '${r['displayName']}';
      found = [
        'Found ${r['displayName'] ?? r['domain']} from $from:',
        if (imap != null) 'Reading: ${imap['host']}:${imap['port']} ${imap['secure'] == true ? 'TLS' : imap['starttls'] == true ? 'STARTTLS' : ''}',
        if (smtp != null) 'Sending: ${smtp['host']}:${smtp['port']} ${smtp['secure'] == true ? 'TLS' : smtp['starttls'] == true ? 'STARTTLS' : ''}',
        ...((r['notes'] as List?) ?? []).map((n) => '$n'),
      ].join('\n');
    } catch (e) {
      found = _error(e);
    } finally {
      if (mounted) setState(() => finding = false);
    }
  }

  Future<void> _test(String id) async {
    setState(() => results[id] = 'testing...');
    try {
      final r = await store.client.postJson('/api/v1/mail/accounts/$id/test');
      results[id] = [if (r['imap'] != null) 'IMAP ${r['imap']}', if (r['smtp'] != null) 'SMTP ${r['smtp']}'].join(' · ');
    } catch (e) {
      results[id] = _error(e);
    }
    if (mounted) setState(() {});
  }

  Future<void> _remove(String id) async {
    try {
      await store.client.deleteJson('/api/v1/mail/accounts/$id');
      await _load();
    } catch (e) {
      store.showPopup(HudPopup(title: 'Mail account', body: _error(e), color: Hud.red));
    }
  }

  @override
  Widget build(BuildContext context) {
    final preset = presets[provider] as Map?;
    final custom = provider == 'custom' || provider == 'smtp-only';
    return HudPanel(
      title: 'Email accounts (IMAP / SMTP)',
      icon: Icons.alternate_email,
      trailing: HudButton(
        label: adding ? 'Cancel' : 'Add account',
        icon: adding ? Icons.close : Icons.add,
        dense: true,
        onPressed: () => setState(() => adding = !adding),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (accounts.isEmpty && !adding)
          const Text('No email accounts yet. Add Gmail, Yahoo, iCloud, Zoho, Fastmail, Proton (Bridge) or any IMAP / SMTP server.', style: _small),
        for (final a in accounts)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(children: [
              const Icon(Icons.mail_outline, size: 16, color: Hud.cyan),
              const SizedBox(width: 8),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${a['label']}', style: _body),
                  Text(
                      results[a['id']] ??
                          '${a['email']} · ${presets[a['provider']]?['label'] ?? a['provider']}'
                              '${a['imap'] == null ? ' · sending only' : ''}',
                      style: _small),
                ]),
              ),
              HudButton(label: 'Test', dense: true, onPressed: () => _test(a['id'].toString())),
              const SizedBox(width: 6),
              HudButton(label: 'Remove', dense: true, color: Hud.red, onPressed: () => _remove(a['id'].toString())),
            ]),
          ),
        if (adding) ...[
          const SizedBox(height: 8),
          DropdownButton<String>(
            value: presets.containsKey(provider) ? provider : null,
            isExpanded: true,
            dropdownColor: Hud.panel,
            style: _body,
            items: [
              for (final e in presets.entries)
                DropdownMenuItem(value: e.key, child: Text('${e.value['label']}')),
            ],
            onChanged: (v) => setState(() => provider = v ?? provider),
          ),
          if (preset?['note'] != null) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('${preset!['note']}', style: _small)),
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
              child: Focus(
                // Leaving the address field fills in the servers by itself.
                onFocusChange: (has) {
                  if (!has && email.text.trim() != lastLookup) _autofill();
                },
                child: TextField(
                  controller: email,
                  style: _body,
                  decoration: _field('Email address', hint: 'servers are filled in for you'),
                  onSubmitted: (_) => _autofill(),
                ),
              ),
            ),
            const SizedBox(width: 8),
            HudButton(label: finding ? 'Finding...' : 'Auto-fill', icon: Icons.auto_fix_high, dense: true, onPressed: finding ? null : _autofill),
          ]),
          if (found != null) Padding(padding: const EdgeInsets.only(top: 4, bottom: 4), child: Text(found!, style: _small)),
          TextField(controller: password, style: _body, obscureText: true, decoration: _field('Password or app password', hint: 'kept encrypted in the Jarvis vault')),
          TextField(controller: label, style: _body, decoration: _field('Name (optional)', hint: 'Work, Personal...')),
          TextField(controller: fromName, style: _body, decoration: _field('Your name on sent mail (optional)')),
          TextField(controller: username, style: _body, decoration: _field('Sign-in name (only if not the email address)')),
          if (custom) ...[
            if (provider != 'smtp-only')
              Row(children: [
                Expanded(flex: 3, child: TextField(controller: imapHost, style: _body, decoration: _field('IMAP server'))),
                const SizedBox(width: 8),
                Expanded(child: TextField(controller: imapPort, style: _body, decoration: _field('Port'))),
                Checkbox(value: imapSecure, onChanged: (v) => setState(() => imapSecure = v ?? true)),
                const Text('TLS', style: _small),
              ]),
            Row(children: [
              Expanded(flex: 3, child: TextField(controller: smtpHost, style: _body, decoration: _field('SMTP server'))),
              const SizedBox(width: 8),
              Expanded(child: TextField(controller: smtpPort, style: _body, decoration: _field('Port'))),
              Checkbox(value: smtpSecure, onChanged: (v) => setState(() => smtpSecure = v ?? false)),
              const Text('TLS (465)', style: _small),
            ]),
          ],
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerLeft,
            child: HudButton(label: saving ? 'Saving...' : 'Save and test', icon: Icons.save_outlined, onPressed: saving ? null : _save),
          ),
          const SizedBox(height: 4),
          const Text('Outlook.com, Hotmail and Microsoft 365 need a Microsoft sign-in instead of a password: coming with the Microsoft connection.', style: _small),
        ],
      ]),
    );
  }
}

// ------------------------------------------------------------ Windows calendar

class WindowsCalendarPanel extends StatefulWidget {
  const WindowsCalendarPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  State<WindowsCalendarPanel> createState() => _WindowsCalendarPanelState();
}

class _WindowsCalendarPanelState extends State<WindowsCalendarPanel> {
  List<dynamic>? events;
  String? error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await widget.store.client.runTool('wincal.events', {'days': 7});
      events = (r is Map ? r['events'] as List? : null) ?? [];
      error = null;
    } catch (e) {
      error = _error(e);
    }
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    return HudPanel(
      title: 'Windows calendar · next 7 days',
      icon: Icons.calendar_month_outlined,
      trailing: IconButton(onPressed: _load, icon: const Icon(Icons.refresh, size: 18, color: Hud.cyan)),
      child: error != null
          ? Text(error!, style: _small)
          : events == null
              ? const Text('Loading...', style: _small)
              : events!.isEmpty
                  ? const Text(
                      'Nothing in the next 7 days. Jarvis reads every calendar Windows Calendar syncs (add accounts in Windows Settings > Accounts > Email & accounts), plus Outlook when it is open, and adds events to its own Jarvis calendar.',
                      style: _small)
                  : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      for (final e in events!.take(25))
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 3),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            SizedBox(width: 110, child: Text(e['allDay'] == true ? '${_when(e['start']).split(' ').take(2).join(' ')} all day' : _when(e['start'].toString()), style: _small)),
                            Expanded(child: Text('${e['title']}${(e['location'] ?? '').toString().isNotEmpty ? ' · ${e['location']}' : ''}', style: _body)),
                            Text('${e['calendar']}', style: _small),
                          ]),
                        ),
                    ]),
    );
  }
}

// ------------------------------------------------------------ VRChat

class VrchatPanel extends StatefulWidget {
  const VrchatPanel({super.key, required this.store});

  final JarvisStore store;

  @override
  State<VrchatPanel> createState() => _VrchatPanelState();
}

class _VrchatPanelState extends State<VrchatPanel> {
  JarvisStore get store => widget.store;
  Map<String, dynamic> status = {};
  List<dynamic> events = [];
  List<String> methods = [];
  String method = 'totp';
  bool busy = false;
  Timer? poll;
  final user = TextEditingController();
  final pass = TextEditingController();
  final code = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    poll?.cancel();
    user.dispose();
    pass.dispose();
    code.dispose();
    super.dispose();
  }

  bool get signedIn => status['signedIn'] == true;
  Map? get qr => status['qr'] as Map?;

  Future<void> _load() async {
    try {
      status = await store.client.getJson('/api/v1/vrchat');
      if (signedIn) {
        poll?.cancel();
        final r = await store.client.runTool('vrchat.events', {'which': 'following', 'limit': 15});
        events = (r is Map ? r['events'] as List? : null) ?? [];
      }
    } catch (_) {}
    if (mounted) setState(() {});
  }

  Future<void> _do(Future<void> Function() work) async {
    setState(() => busy = true);
    try {
      await work();
    } catch (e) {
      store.showPopup(HudPopup(title: 'VRChat', body: _error(e), color: Hud.red, icon: Icons.error_outline));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _login() => _do(() async {
        final r = await store.client.postJson('/api/v1/vrchat/login', {'username': user.text.trim(), 'password': pass.text});
        pass.clear();
        if (r['needsTwoFactor'] == true) {
          methods = ((r['methods'] as List?) ?? []).map((m) => m.toString()).toList();
          method = methods.contains('totp') ? 'totp' : (methods.isNotEmpty ? methods.first : 'totp');
        } else {
          methods = [];
        }
        await _load();
      });

  Future<void> _verify() => _do(() async {
        await store.client.postJson('/api/v1/vrchat/2fa', {'code': code.text.trim(), 'method': method});
        code.clear();
        methods = [];
        await _load();
      });

  Future<void> _qr() => _do(() async {
        await store.client.postJson('/api/v1/vrchat/qr');
        await _load();
        poll?.cancel();
        // The Core checks VRChat; the app only watches the Core.
        poll = Timer.periodic(const Duration(seconds: 3), (_) async {
          await _load();
          final state = qr?['state'];
          if (state != 'waiting') poll?.cancel();
          if (state == 'expired' || state == 'failed') {
            store.showPopup(HudPopup(title: 'VRChat QR sign-in', body: state == 'expired' ? 'The QR code expired. Make a new one.' : 'QR sign-in failed: ${qr?['error'] ?? ''}', color: Hud.amber));
          }
        });
      });

  Future<void> _cancelQr() => _do(() async {
        poll?.cancel();
        await store.client.deleteJson('/api/v1/vrchat/qr');
        await _load();
      });

  Future<void> _logout() => _do(() async {
        await store.client.postJson('/api/v1/vrchat/logout');
        events = [];
        await _load();
      });

  @override
  Widget build(BuildContext context) {
    final waiting = qr?['state'] == 'waiting';
    String? image = waiting ? qr!['image']?.toString() : null;
    return HudPanel(
      title: signedIn ? 'VRChat · ${status['user']?['displayName'] ?? ''}' : 'VRChat',
      icon: Icons.vrpano_outlined,
      highlight: signedIn,
      trailing: signedIn ? HudButton(label: 'Sign out', dense: true, color: Hud.red, onPressed: busy ? null : _logout) : null,
      child: signedIn
          ? Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Events from groups you follow. Jarvis tells you before they start; ask "what VRChat events are on tonight?" or "who is online in VRChat?".', style: _small),
              const SizedBox(height: 6),
              if (events.isEmpty) const Text('No upcoming events from followed groups.', style: _small),
              for (final e in events)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    SizedBox(width: 110, child: Text(_when(e['startsAt'].toString()), style: _small)),
                    Expanded(child: Text('${e['title']}', style: _body)),
                    Text('${e['group'] ?? ''}', style: _small),
                  ]),
                ),
            ])
          : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (image != null && image.contains(',')) ...[
                Center(child: Image.memory(base64Decode(image.split(',').last), width: 200, height: 200)),
                const SizedBox(height: 6),
                Text('Scan with your phone (signed in to vrchat.com) and approve. Code ${qr!['userCode'] ?? ''}.', style: _small, textAlign: TextAlign.center),
                const SizedBox(height: 6),
                Center(child: HudButton(label: 'Cancel', dense: true, onPressed: _cancelQr)),
              ] else if (methods.isNotEmpty) ...[
                Text('Enter the code from ${method == 'emailOtp' ? 'the email VRChat sent you' : method == 'otp' ? 'your recovery codes' : 'your authenticator app'}.', style: _small),
                Row(children: [
                  Expanded(child: TextField(controller: code, style: _body, decoration: _field('Code'), onSubmitted: (_) => _verify())),
                  const SizedBox(width: 8),
                  DropdownButton<String>(
                    value: method,
                    dropdownColor: Hud.panel,
                    style: _body,
                    items: [
                      for (final m in {...methods, 'otp'})
                        DropdownMenuItem(value: m, child: Text(m == 'totp' ? 'Authenticator' : m == 'emailOtp' ? 'Email code' : 'Recovery code')),
                    ],
                    onChanged: (v) => setState(() => method = v ?? method),
                  ),
                  const SizedBox(width: 8),
                  HudButton(label: 'Verify', dense: true, onPressed: busy ? null : _verify),
                ]),
              ] else ...[
                TextField(controller: user, style: _body, decoration: _field('Username or email')),
                TextField(controller: pass, style: _body, obscureText: true, decoration: _field('Password', hint: 'sent to VRChat only; never stored'), onSubmitted: (_) => _login()),
                const SizedBox(height: 8),
                Row(children: [
                  HudButton(label: 'Sign in', icon: Icons.login, onPressed: busy ? null : _login),
                  const SizedBox(width: 8),
                  HudButton(label: 'Sign in with QR code', icon: Icons.qr_code_2, onPressed: busy ? null : _qr),
                ]),
                const SizedBox(height: 4),
                const Text('Only the VRChat session is kept, encrypted in the Jarvis vault.', style: _small),
              ],
            ]),
    );
  }
}
