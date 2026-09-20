import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'session.dart';

/// What an alert is about (drives its icon and where tapping it goes).
enum AlertKind { rma, onsite, inquiry, system }

class AppAlert {
  AppAlert({
    required this.id,
    required this.kind,
    required this.title,
    required this.at,
    this.sub = '',
    this.ref,
    this.serverId,
    this.read = false,
  });

  /// Unique and stable, so the same change is never alerted twice.
  final String id;
  final AlertKind kind;
  final String title;
  final String sub;
  final DateTime at;

  /// The record it's about (an RMA id, a job id) for opening it on tap.
  final String? ref;

  /// Set when this alert mirrors a server-side notification (firm admin), so
  /// reading it can be reported back.
  final String? serverId;
  bool read;

  Map<String, dynamic> toJson() => {'id': id, 'kind': kind.name, 'title': title, 'sub': sub, 'at': at.toIso8601String(), 'ref': ref, 'serverId': serverId, 'read': read};

  factory AppAlert.fromJson(Map<String, dynamic> j) => AppAlert(
        id: '${j['id']}',
        kind: AlertKind.values.firstWhere((k) => k.name == j['kind'], orElse: () => AlertKind.system),
        title: '${j['title']}',
        sub: '${j['sub'] ?? ''}',
        at: DateTime.tryParse('${j['at']}') ?? DateTime.now(),
        ref: j['ref'] as String?,
        serverId: j['serverId'] as String?,
        read: j['read'] == true,
      );
}

/// Decides what (if anything) a change is worth telling the user about.
/// [before] is null when the record wasn't there last time.
typedef AlertBuilder = AppAlert? Function(String id, String? before, String now);

/// The in-app inbox. The backend has no per-user notification feed (only firm
/// notifications for the firm admin), so alerts are worked out on the device:
/// each time a list is refreshed it's compared with what was seen last time,
/// and differences become alerts. Stored per signed-in user.
class AlertsStore extends ChangeNotifier {
  AlertsStore(this._session);
  final AppSession _session;

  static const _maxAlerts = 100;
  static const _burst = 10;

  final List<AppAlert> _alerts = [];
  final Map<String, Map<String, String>> _snapshots = {};
  String? _userId;

  List<AppAlert> get alerts => List.unmodifiable(_alerts);
  int get unread => _alerts.where((a) => !a.read).length;

  String get _prefsKey => 'alerts_v1_$_userId';

  Future<void> load(String userId) async {
    _userId = userId;
    _alerts.clear();
    _snapshots.clear();
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_prefsKey);
    if (raw != null && raw.isNotEmpty) {
      try {
        final j = jsonDecode(raw) as Map<String, dynamic>;
        _alerts.addAll((j['alerts'] as List? ?? []).map((e) => AppAlert.fromJson(Map<String, dynamic>.from(e as Map))));
        (j['snapshots'] as Map? ?? {}).forEach((k, v) => _snapshots['$k'] = Map<String, String>.from(v as Map));
      } catch (_) {
        await prefs.remove(_prefsKey);
      }
    }
    notifyListeners();
  }

  void reset() {
    _alerts.clear();
    _snapshots.clear();
    _userId = null;
    notifyListeners();
  }

  Future<void> _save() async {
    if (_userId == null) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefsKey, jsonEncode({'alerts': _alerts.map((a) => a.toJson()).toList(), 'snapshots': _snapshots}));
  }

  /// Compares [states] (record id → a string describing its current state)
  /// with what was seen for [source] last time and turns differences into
  /// alerts via [build]. The very first look at a source only records a
  /// baseline, so signing in never dumps a backlog of "new" alerts.
  /// Returns how many alerts were added.
  ///
  /// More than [_burst] changes at once (a bulk import, a first look after a long
  /// absence) collapse into one alert using [bulkTitle], rather than burying the
  /// inbox. Only call this after a *successful* fetch — a failed one would look
  /// like everything vanished and then reappeared as new.
  int observe({required String source, required Map<String, String> states, required AlertBuilder build, String Function(int n)? bulkTitle}) {
    final previous = _snapshots[source];
    _snapshots[source] = Map<String, String>.from(states);
    final fresh = <AppAlert>[];
    if (previous != null) {
      for (final e in states.entries) {
        final before = previous[e.key];
        if (before == e.value) continue;
        final alert = build(e.key, before, e.value);
        if (alert != null && !_alerts.any((x) => x.id == alert.id)) fresh.add(alert);
      }
    }
    var added = 0;
    if (bulkTitle != null && fresh.length > _burst) {
      _alerts.add(AppAlert(id: '$source:bulk:${DateTime.now().microsecondsSinceEpoch}', kind: fresh.first.kind, title: bulkTitle(fresh.length), at: DateTime.now()));
      added = 1;
    } else {
      _alerts.addAll(fresh);
      added = fresh.length;
    }
    _finish(added);
    return added;
  }

  /// Mirrors server-side notifications (firm admin). New ones become unread
  /// alerts; ones already read on the server are marked read here too.
  int mergeServer(List<AppAlert> serverAlerts) {
    // The first sync after sign-in shows what's already waiting; only later
    // arrivals are "new" enough to announce.
    final firstSync = !_alerts.any((a) => a.serverId != null);
    var added = 0;
    for (final s in serverAlerts) {
      final i = _alerts.indexWhere((a) => a.id == s.id);
      if (i == -1) {
        _alerts.add(s);
        added++;
      } else if (s.read && !_alerts[i].read) {
        _alerts[i].read = true;
      }
    }
    _finish(added, announce: !firstSync);
    return added;
  }

  void _finish(int added, {bool announce = true}) {
    _alerts.sort((a, b) => b.at.compareTo(a.at));
    if (_alerts.length > _maxAlerts) _alerts.removeRange(_maxAlerts, _alerts.length);
    if (added > 0 && announce) {
      final latest = _alerts.firstWhere((a) => !a.read, orElse: () => _alerts.first);
      _session.showToast(added == 1 ? latest.title : '$added new alerts');
    }
    _save();
    notifyListeners();
  }

  Future<void> markRead(AppAlert a) async {
    if (a.read) return;
    a.read = true;
    await _save();
    notifyListeners();
    if (a.serverId != null && _session.user?.role == 'firmAdmin') {
      // Best effort: the local copy is already read either way.
      try {
        await _session.api.request('PATCH', '/api/firm-admin/notifications', body: {'notificationId': a.serverId});
      } catch (_) {}
    }
  }

  Future<void> markAllRead() async {
    final unread = _alerts.where((a) => !a.read).toList();
    for (final a in unread) {
      a.read = true;
    }
    await _save();
    notifyListeners();
    if (_session.user?.role == 'firmAdmin') {
      for (final a in unread.where((a) => a.serverId != null)) {
        try {
          await _session.api.request('PATCH', '/api/firm-admin/notifications', body: {'notificationId': a.serverId});
        } catch (_) {}
      }
    }
  }
}
