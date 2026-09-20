import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';
import 'session.dart';

enum QueuedState { pending, failed }

/// One write the user made that couldn't reach the server yet.
class QueuedAction {
  QueuedAction({
    required this.id,
    required this.label,
    required this.method,
    required this.path,
    required this.createdAt,
    this.body,
    this.key,
    this.state = QueuedState.pending,
    this.error,
  });

  final String id;

  /// Human description for the queue screen ("Ticket OS-2026-0005 · Start work").
  final String label;
  final String method;
  final String path;
  final Object? body;

  /// Groups actions on the same record (e.g. an on-site job id), so later steps
  /// stay behind earlier ones and the UI can show the queued status.
  final String? key;
  final DateTime createdAt;
  QueuedState state;
  String? error;

  Map<String, dynamic> toJson() => {
        'id': id,
        'label': label,
        'method': method,
        'path': path,
        'body': body,
        'key': key,
        'createdAt': createdAt.toIso8601String(),
        'state': state.name,
        'error': error,
      };

  factory QueuedAction.fromJson(Map<String, dynamic> j) => QueuedAction(
        id: '${j['id']}',
        label: '${j['label']}',
        method: '${j['method']}',
        path: '${j['path']}',
        body: j['body'],
        key: j['key'] as String?,
        createdAt: DateTime.tryParse('${j['createdAt']}') ?? DateTime.now(),
        state: j['state'] == 'failed' ? QueuedState.failed : QueuedState.pending,
        error: j['error'] as String?,
      );
}

/// What happened when an action was attempted.
enum QueueOutcome { sent, queued, rejected }

class QueueResult {
  const QueueResult(this.outcome, [this.message]);
  final QueueOutcome outcome;

  /// The server's message when [outcome] is [QueueOutcome.rejected].
  final String? message;
  bool get ok => outcome != QueueOutcome.rejected;
}

/// Offline write queue. Actions that fail only because there's no connection
/// are stored (per signed-in user, on the device) and replayed in order when
/// the connection returns. A reply from the server — even an error — is never
/// queued: that's a real answer the user needs to see.
class OfflineQueue extends ChangeNotifier {
  OfflineQueue(this._session);
  final AppSession _session;

  static const _timeout = Duration(seconds: 15);
  static const _syncEvery = Duration(seconds: 30);

  final List<QueuedAction> _items = [];
  String? _userId;
  Timer? _timer;
  bool syncing = false;

  /// Bumped after any replay that changed server state, so screens showing
  /// server data know to refresh.
  int syncedTick = 0;

  List<QueuedAction> get items => List.unmodifiable(_items);
  int get pendingCount => _items.where((a) => a.state == QueuedState.pending).length;
  int get failedCount => _items.where((a) => a.state == QueuedState.failed).length;
  int get count => _items.length;

  static bool isNetworkError(Object e) => e is SocketException || e is TimeoutException || e is http.ClientException || e is HandshakeException;

  String get _prefsKey => 'offline_queue_$_userId';

  Future<void> load(String userId) async {
    _userId = userId;
    _items.clear();
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_prefsKey);
    if (raw != null && raw.isNotEmpty) {
      try {
        _items.addAll((jsonDecode(raw) as List).map((e) => QueuedAction.fromJson(Map<String, dynamic>.from(e as Map))));
      } catch (_) {
        // A corrupt queue must never block sign-in; start clean.
        await prefs.remove(_prefsKey);
      }
    }
    _schedule();
    notifyListeners();
  }

  /// Signed out: drop the in-memory copy (the stored copy stays for next sign-in).
  void reset() {
    _timer?.cancel();
    _timer = null;
    _items.clear();
    _userId = null;
    notifyListeners();
  }

  Future<void> _save() async {
    if (_userId == null) return;
    final prefs = await SharedPreferences.getInstance();
    if (_items.isEmpty) {
      await prefs.remove(_prefsKey);
    } else {
      await prefs.setString(_prefsKey, jsonEncode(_items.map((a) => a.toJson()).toList()));
    }
  }

  void _schedule() {
    _timer?.cancel();
    _timer = null;
    if (pendingCount > 0) _timer = Timer.periodic(_syncEvery, (_) => sync());
  }

  /// Send now if possible; otherwise store for later.
  Future<QueueResult> perform({required String label, required String method, required String path, Object? body, String? key}) async {
    // Stay behind anything already waiting on the same record so order holds.
    final blocked = key != null && _items.any((a) => a.key == key);
    if (!blocked) {
      try {
        await _session.api.request(method, path, body: body).timeout(_timeout);
        return const QueueResult(QueueOutcome.sent);
      } on ApiException catch (e) {
        return QueueResult(QueueOutcome.rejected, e.message);
      } catch (e) {
        if (!isNetworkError(e)) return QueueResult(QueueOutcome.rejected, e.toString());
      }
    }
    _items.add(QueuedAction(id: '${DateTime.now().microsecondsSinceEpoch}', label: label, method: method, path: path, body: body, key: key, createdAt: DateTime.now()));
    await _save();
    _schedule();
    notifyListeners();
    return const QueueResult(QueueOutcome.queued);
  }

  /// The status a record will have once its queued steps land, or [fallback].
  String effectiveStatus(String? key, String fallback) {
    if (key == null) return fallback;
    for (final a in _items.reversed) {
      if (a.key == key && a.state == QueuedState.pending && a.body is Map && (a.body as Map)['status'] != null) {
        return '${(a.body as Map)['status']}';
      }
    }
    return fallback;
  }

  bool hasPending(String? key) => key != null && _items.any((a) => a.key == key && a.state == QueuedState.pending);

  /// Replays pending actions in order. Stops at the first sign we're still
  /// offline (or the server is down); a 4xx marks that one action failed and
  /// moves on, so one stale step can't wedge the rest.
  Future<void> sync() async {
    if (syncing || pendingCount == 0) return;
    syncing = true;
    notifyListeners();
    var changed = false;
    try {
      for (final a in List<QueuedAction>.from(_items)) {
        if (a.state != QueuedState.pending) continue;
        try {
          await _session.api.request(a.method, a.path, body: a.body).timeout(_timeout);
          _items.remove(a);
          changed = true;
        } on ApiException catch (e) {
          if (e.statusCode == 401) {
            await _session.logout();
            break;
          }
          if (e.statusCode >= 500) break; // server trouble: try again later
          a.state = QueuedState.failed;
          a.error = e.message;
          changed = true;
        } catch (e) {
          if (isNetworkError(e)) break; // still offline
          a.state = QueuedState.failed;
          a.error = e.toString();
          changed = true;
        }
      }
    } finally {
      syncing = false;
      await _save();
      _schedule();
      if (changed) syncedTick++;
      notifyListeners();
    }
  }

  /// Give a failed action another go (e.g. after fixing the cause).
  Future<void> retry(String id) async {
    final a = _items.where((x) => x.id == id).firstOrNull;
    if (a == null) return;
    a.state = QueuedState.pending;
    a.error = null;
    await _save();
    _schedule();
    notifyListeners();
    await sync();
  }

  Future<void> discard(String id) async {
    _items.removeWhere((a) => a.id == id);
    await _save();
    _schedule();
    notifyListeners();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }
}
