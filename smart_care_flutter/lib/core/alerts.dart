import 'dart:async';

import 'package:flutter/foundation.dart';

import 'api_client.dart';
import 'session.dart';

/// What an alert is about (drives its icon and where tapping it goes).
enum AlertKind { rma, onsite, challan, inquiry, system, directStockBill }

class AppAlert {
  AppAlert({required this.id, required this.kind, required this.title, required this.at, this.sub = '', this.ref, this.read = false});

  /// The server's notification id.
  final String id;
  final AlertKind kind;
  final String title;
  final String sub;
  final DateTime at;

  /// The record it's about (an RMA id, an on-site request id) for opening it on tap.
  /// Notifications from before per-user delivery may carry a ticket number instead.
  final String? ref;
  bool read;

  static final _ticket = RegExp(r'OS-\d{4}-\d+', caseSensitive: false);

  /// Platform "payment reminder" notices about a firm's subscription — not shown
  /// in the app on either store (App Store guideline 3.1.1, PRD US-002); the web still does.
  static bool _isPaymentNotice(Object? row) => row is Map && '${row['title'] ?? ''}'.trim().toLowerCase() == 'payment reminder';
  static bool visibleOnThisPlatform(Object? row) => !_isPaymentNotice(row);

  factory AppAlert.fromServer(Map<String, dynamic> j) {
    final title = '${j['title'] ?? ''}'.trim();
    final message = '${j['message'] ?? ''}'.trim();
    var ref = j['ref'] as String?;
    // Old firm-wide notifications have no ref; their text names the ticket.
    ref ??= _ticket.firstMatch('$title $message')?.group(0);
    return AppAlert(
      id: '${j['id'] ?? j['_id']}',
      kind: AlertKind.values.firstWhere((k) => k.name == j['kind'], orElse: () => AlertKind.system),
      title: title.isEmpty ? 'Notification' : title,
      sub: message,
      at: DateTime.tryParse('${j['createdAt']}')?.toLocal() ?? DateTime.now(),
      ref: ref,
      read: j['isRead'] == true,
    );
  }
}

/// The in-app inbox for the signed-in user.
///
/// It only mirrors the server's per-user inbox (`/api/notifications`): the
/// backend decides who each notification is for, so everything here is
/// already meant for this user and nobody else. Nothing is worked out on the
/// device any more.
class AlertsStore extends ChangeNotifier {
  AlertsStore(this._session);
  final AppSession _session;

  static const _pageSize = 40;

  final List<AppAlert> _alerts = [];
  int _unread = 0;
  bool _hasMore = false;
  bool _loadedOnce = false;
  bool _loading = false;
  String? _userId;

  /// Bumped whenever a refresh brings in notifications that weren't there
  /// before; screens listen to it to reload the records they show.
  int arrivals = 0;

  /// Limit notices for firm admins, worked out from `GET /api/me/usage` (no plan or purchase wording).
  List<AppAlert> _usage = const [];

  List<AppAlert> get alerts => List.unmodifiable([..._usage, ..._alerts]);
  int get unread => _unread;
  bool get hasMore => _hasMore;
  bool get loadedOnce => _loadedOnce;
  bool get loading => _loading;

  /// Starts (or restarts) the inbox for [userId]. Whatever is already waiting
  /// is shown without announcing it.
  Future<void> load(String userId) async {
    reset(notify: false);
    _userId = userId;
    unawaited(refreshUsage());
    await refresh(announce: false);
  }

  void reset({bool notify = true}) {
    _alerts.clear();
    _unread = 0;
    _hasMore = false;
    _loadedOnce = false;
    _loading = false;
    _userId = null;
    _usage = const [];
    if (notify) notifyListeners();
  }

  static const _usageLabels = {
    'employees': 'employees',
    'engineers': 'engineers',
    'monthlyServiceRequests': 'service requests this month',
    'products': 'products',
    'storageGb': 'storage',
    'branches': 'service centers',
  };

  /// Alerts for limits at 80% or more, from the usage list the server returns (API.md L1). Only firm
  /// admins and owners get them. Never throws; an older server (404) just has none.
  Future<void> refreshUsage() async {
    final user = _session.user;
    if (user == null || user.role != 'firmAdmin') return;
    final userId = _userId;
    try {
      final res = await _session.api.request('GET', '/api/me/usage');
      if (_userId != userId) return;
      final data = res.data;
      _usage = usageAlertsFrom(data is Map ? data['usage'] : null, now: DateTime.now());
      notifyListeners();
    } catch (_) {
      // Keep what we have.
    }
  }

  /// Pure: turns the `usage` array into alerts (80% = "used", 100% = "reached its limit").
  static List<AppAlert> usageAlertsFrom(Object? usage, {required DateTime now}) {
    if (usage is! List) return const [];
    final out = <AppAlert>[];
    for (final u in usage) {
      if (u is! Map) continue;
      final resource = '${u['resource']}';
      final label = _usageLabels[resource];
      final limit = u['limit'];
      final percent = u['percent'];
      if (label == null || limit is! num || percent is! num || percent < 80) continue;
      final full = percent >= 100;
      out.add(AppAlert(
        id: 'usage-$resource-${full ? 100 : 80}',
        kind: AlertKind.system,
        title: full ? 'Limit reached' : 'Nearing a limit',
        sub: full
            ? 'Your organization has reached its limit of ${limit.toInt()} $label. Existing records can still be updated. Please ask your administrator.'
            : 'Your organization has used ${percent.floor()}% of its $label.',
        at: now,
        read: true, // informational: never counted as unread
      ));
    }
    return out;
  }

  /// Fetches the newest notifications. Failures are silent (the inbox just
  /// stays as it was); a later refresh tries again.
  Future<void> refresh({bool announce = true}) async {
    final userId = _userId;
    if (userId == null || _loading) return;
    _loading = true;
    try {
      final res = await _session.api.request('GET', '/api/notifications', query: {'limit': _pageSize});
      if (_userId != userId) return; // signed out / switched account meanwhile
      final data = res.data;
      final rows = data is Map ? (data['notifications'] as List? ?? const []) : const [];
      final fresh = [for (final r in rows.where(AppAlert.visibleOnThisPlatform)) AppAlert.fromServer(Map<String, dynamic>.from(r as Map))];

      final known = _alerts.map((a) => a.id).toSet();
      final arrived = fresh.where((a) => !known.contains(a.id) && !a.read).toList();

      // Keep older pages that were loaded, replace the newest page with what the server says now.
      final freshIds = fresh.map((a) => a.id).toSet();
      final older = _alerts.where((a) => !freshIds.contains(a.id) && fresh.isNotEmpty && a.at.isBefore(fresh.last.at)).toList();
      _alerts
        ..clear()
        ..addAll(fresh)
        ..addAll(older);
      // The server's unread count includes payment notices this app hides; when any were hidden, count what is shown.
      final serverUnread = data is Map ? (data['unread'] as num?)?.toInt() : null;
      _unread = serverUnread != null && fresh.length == rows.length ? serverUnread : fresh.where((a) => !a.read).length;
      _hasMore = older.isNotEmpty ? _hasMore : data is Map && data['hasMore'] == true;

      final firstLoad = !_loadedOnce;
      _loadedOnce = true;
      if (!firstLoad && arrived.isNotEmpty) {
        arrivals++;
        if (announce) _session.showToast(arrived.length == 1 ? arrived.first.title : '${arrived.length} new alerts');
      }
      notifyListeners();
    } catch (_) {
      // Keep what we have.
    } finally {
      _loading = false;
    }
  }

  /// Loads the next, older page.
  Future<void> loadMore() async {
    final userId = _userId;
    if (userId == null || _loading || !_hasMore || _alerts.isEmpty) return;
    _loading = true;
    notifyListeners();
    try {
      final res = await _session.api.request('GET', '/api/notifications', query: {'limit': _pageSize, 'before': _alerts.last.at.toUtc().toIso8601String()});
      if (_userId != userId) return;
      final data = res.data;
      final rows = data is Map ? (data['notifications'] as List? ?? const []) : const [];
      final known = _alerts.map((a) => a.id).toSet();
      _alerts.addAll([for (final r in rows.where(AppAlert.visibleOnThisPlatform)) AppAlert.fromServer(Map<String, dynamic>.from(r as Map))].where((a) => !known.contains(a.id)));
      _hasMore = data is Map && data['hasMore'] == true;
    } catch (_) {
      // Leave the button; they can try again.
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  Future<void> markRead(AppAlert a) async {
    if (a.read) return;
    a.read = true;
    if (a.id.startsWith('usage-')) return; // local notice, nothing on the server
    if (_unread > 0) _unread--;
    notifyListeners();
    try {
      await _session.api.request('PATCH', '/api/notifications/${a.id}/read');
    } on ApiException catch (e) {
      // Not ours / already gone: nothing to undo. Anything else: put it back so it isn't lost.
      if (e.statusCode != 404) _restoreUnread(a);
    } catch (_) {
      _restoreUnread(a);
    }
  }

  void _restoreUnread(AppAlert a) {
    if (!a.read) return;
    a.read = false;
    _unread++;
    notifyListeners();
  }

  Future<void> markAllRead() async {
    final unread = _alerts.where((a) => !a.read).toList();
    if (unread.isEmpty && _unread == 0) return;
    for (final a in unread) {
      a.read = true;
    }
    final before = _unread;
    _unread = 0;
    notifyListeners();
    try {
      await _session.api.request('POST', '/api/notifications/read-all');
    } catch (_) {
      for (final a in unread) {
        a.read = false;
      }
      _unread = before;
      notifyListeners();
    }
  }
}
