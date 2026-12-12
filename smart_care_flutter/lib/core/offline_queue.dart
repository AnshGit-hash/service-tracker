import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';
import 'helpers.dart';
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
    this.attempts = 0,
    this.nextAttemptAt,
    this.heldForAccess = false,
  });

  /// Also sent as the `Idempotency-Key` header on every attempt, so a server
  /// that supports it can recognise a replay of a request that already landed.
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

  /// How many times the server answered "try later" (5xx / 429) for this action.
  int attempts;

  /// Do not retry before this moment (exponential backoff / Retry-After).
  DateTime? nextAttemptAt;

  /// Kept back because the firm's access was view-only (or ended), not because of a network problem.
  /// Once such a write is older than [OfflineQueue.heldWriteMaxAge] it is not replayed on its own.
  bool heldForAccess;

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
        'attempts': attempts,
        'nextAttemptAt': nextAttemptAt?.toIso8601String(),
        'heldForAccess': heldForAccess,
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
        attempts: (j['attempts'] as num?)?.toInt() ?? 0,
        nextAttemptAt: DateTime.tryParse('${j['nextAttemptAt']}'),
        heldForAccess: j['heldForAccess'] == true,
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

/// Backoff before the next try after [attempts] "try later" answers:
/// 30 s, 1 min, 2 min, 4 min ... capped at [cap]. A server `Retry-After`
/// wins when it is longer.
Duration queueBackoff(int attempts, {int? retryAfterSeconds, Duration base = const Duration(seconds: 30), Duration cap = const Duration(minutes: 15)}) {
  final exp = base * pow(2, min(max(0, attempts - 1), 20)).toInt(); // clamp: no overflow for huge counts
  var d = exp > cap ? cap : exp;
  if (retryAfterSeconds != null && retryAfterSeconds > 0) {
    final ra = Duration(seconds: retryAfterSeconds);
    if (ra > d) d = ra > const Duration(hours: 1) ? const Duration(hours: 1) : ra;
  }
  return d;
}

/// True when a rejection only says the record is already where this step
/// would have put it (a replay of a step that did land), e.g.
/// "Invalid status transition from on_hold to on_hold." Safe to treat as done.
bool isAlreadyInRequestedState(String message) {
  final m = RegExp(r'status transition from (\w+) to (\w+)', caseSensitive: false).firstMatch(message);
  return m != null && m.group(1)!.toLowerCase() == m.group(2)!.toLowerCase();
}

/// Offline write queue. Actions that fail only because there's no connection
/// (or the server/proxy is briefly down) are stored per signed-in user, on the
/// device, and replayed in order when the connection returns. A real answer
/// from the server (4xx) is never retried: it goes to the visible "failed"
/// list with the server's message and does not hold up anything else.
class OfflineQueue extends ChangeNotifier {
  OfflineQueue(this._session);
  final AppSession _session;

  static const _timeout = Duration(seconds: 15);
  static const _syncEvery = Duration(seconds: 30);

  /// After this many "server trouble" answers in a row an action stops
  /// retrying on its own and waits in the failed list (retry/discard by hand).
  static const maxServerAttempts = 8;

  /// A write held for view-only access that is older than this waits for the user ("Send" / "Discard")
  /// instead of replaying by itself when access returns: the data may be out of date by then.
  static const heldWriteMaxAge = Duration(hours: 72);

  /// True for a write held for access that is too old to replay on its own.
  bool isStaleHeld(QueuedAction a) => a.heldForAccess && a.state == QueuedState.pending && clock().difference(a.createdAt) > heldWriteMaxAge;

  int get staleHeldCount => _items.where(isStaleHeld).length;

  /// Injectable for tests.
  @visibleForTesting
  DateTime Function() clock = DateTime.now;

  final List<QueuedAction> _items = [];
  String? _userId;
  Timer? _timer;
  bool syncing = false;
  Completer<void>? _syncDone;

  /// Bumped after any replay that changed server state, so screens showing
  /// server data know to refresh.
  int syncedTick = 0;

  List<QueuedAction> get items => List.unmodifiable(_items);
  int get pendingCount => _items.where((a) => a.state == QueuedState.pending).length;
  int get failedCount => _items.where((a) => a.state == QueuedState.failed).length;
  int get count => _items.length;

  static bool isNetworkError(Object e) => e is SocketException || e is TimeoutException || e is http.ClientException || e is HandshakeException;

  static const _prefsPrefix = 'offline_queue_';
  String get _prefsKey => '$_prefsPrefix$_userId';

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

  /// Signed out: drop the in-memory copy (the stored copy stays unless [wipe]d).
  void reset() {
    _timer?.cancel();
    _timer = null;
    _items.clear();
    _userId = null;
    notifyListeners();
  }

  /// How many unsent actions are stored on the device, for every user.
  static Future<int> storedCount() async {
    final prefs = await SharedPreferences.getInstance();
    var n = 0;
    for (final k in prefs.getKeys().where((k) => k.startsWith(_prefsPrefix))) {
      try {
        final v = jsonDecode(prefs.getString(k) ?? '[]');
        if (v is List) n += v.length;
      } catch (_) {}
    }
    return n;
  }

  /// Deletes every stored queue (this user's and any other user's left over
  /// from a previous sign-in) from the device.
  static Future<void> wipeStored({String? exceptUserId}) async {
    final prefs = await SharedPreferences.getInstance();
    for (final k in prefs.getKeys().where((k) => k.startsWith(_prefsPrefix)).toList()) {
      if (exceptUserId != null && k == '$_prefsPrefix$exceptUserId') continue;
      await prefs.remove(k);
    }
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
    // Stay behind anything still waiting to be sent on the same record so order
    // holds. (A step that already failed for good does not hold later ones.)
    final blocked = hasPending(key);
    // One id for the first attempt and every replay: used as the idempotency key.
    final id = '${DateTime.now().microsecondsSinceEpoch}';
    int attempts = 0;
    DateTime? nextAttemptAt;
    // While access is view-only (or ended) nothing is sent; the step waits in the queue.
    if (!blocked && !_session.writesHeld) {
      try {
        await _session.api.request(method, path, body: body, timeout: _timeout, idempotencyKey: id, guard: false);
        return const QueueResult(QueueOutcome.sent);
      } on ApiException catch (e) {
        if (isAlreadyInRequestedState(e.message)) return const QueueResult(QueueOutcome.sent);
        // The firm just went view-only: keep the step, it is not a failure.
        if (e.isReadOnly || e.isBlocked) {
          _items.add(QueuedAction(id: id, label: label, method: method, path: path, body: body, key: key, createdAt: DateTime.now(), heldForAccess: true));
          await _save();
          _schedule();
          notifyListeners();
          return const QueueResult(QueueOutcome.queued);
        }
        // Server trouble (bad gateway, 503, 429 ...) is not a real answer about
        // this step: keep it and try again later instead of making the user redo it.
        if (e.accountInactive || (!e.isRetryable && !e.sessionExpired)) return QueueResult(QueueOutcome.rejected, friendlyError(e));
        // A dead session (the user is being signed out) keeps the step instead of losing it:
        // it replays after the same user signs in again.
        if (!e.sessionExpired) {
          attempts = 1;
          nextAttemptAt = clock().add(queueBackoff(1, retryAfterSeconds: e.retryAfterSeconds));
        }
      } catch (e) {
        if (!isNetworkError(e)) return QueueResult(QueueOutcome.rejected, e.toString());
      }
    }
    _items.add(QueuedAction(id: id, label: label, method: method, path: path, body: body, key: key, createdAt: DateTime.now(), attempts: attempts, nextAttemptAt: nextAttemptAt, heldForAccess: _session.writesHeld));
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

  /// Before a direct (non-queued) action on a record: if steps are still
  /// waiting for it, try to send them now and wait. Returns true when nothing
  /// is left pending for [key], i.e. it is safe to go ahead.
  Future<bool> flushFor(String? key) async {
    if (!hasPending(key)) return true;
    await sync(force: true);
    return !hasPending(key);
  }

  /// Replays pending actions in order. Offline stops the pass (everything
  /// stays pending). "Server trouble" (5xx, 429, non-JSON proxy pages) backs
  /// that one action off exponentially and holds back only later steps on the
  /// same record. Any other 4xx marks that one action failed and moves on.
  /// [force] ignores backoff timers (user tapped "Sync now").
  Future<void> sync({bool force = false}) async {
    if (syncing) {
      await _syncDone?.future;
      if (force) return sync(force: true); // the pass we waited for may have skipped steps in backoff
      return;
    }
    if (pendingCount == 0) return;
    if (_session.writesHeld) return; // view-only: hold everything until access is active again
    syncing = true;
    _syncDone = Completer<void>();
    notifyListeners();
    var changed = false;
    final heldKeys = <String>{};
    try {
      for (final a in List<QueuedAction>.from(_items)) {
        if (a.state != QueuedState.pending) continue;
        if (a.key != null && heldKeys.contains(a.key)) continue;
        // Too old to replay by itself: wait for the user, and keep later steps on the same record behind it.
        if (isStaleHeld(a)) {
          if (a.key != null) heldKeys.add(a.key!);
          continue;
        }
        if (!force && a.nextAttemptAt != null && clock().isBefore(a.nextAttemptAt!)) {
          if (a.key != null) heldKeys.add(a.key!);
          continue;
        }
        try {
          await _session.api.request(a.method, a.path, body: a.body, timeout: _timeout, idempotencyKey: a.id, guard: false);
          _items.remove(a);
          changed = true;
        } on ApiException catch (e) {
          if (e.sessionExpired || e.accountInactive) break; // the client is signing out; keep the work
          if (e.isReadOnly || e.isBlocked) {
            a.heldForAccess = true;
            await _save();
            break;
          } // view-only: keep every step, not a failure, nothing else would land either
          if (isAlreadyInRequestedState(e.message)) {
            _items.remove(a); // it did land the first time
            changed = true;
          } else if (e.isRetryable) {
            a.attempts++;
            if (a.attempts >= maxServerAttempts && !e.isRateLimited) {
              a.state = QueuedState.failed;
              a.error = '${friendlyError(e)} (gave up after ${a.attempts} tries)';
              a.nextAttemptAt = null;
              changed = true;
            } else {
              a.nextAttemptAt = clock().add(queueBackoff(a.attempts, retryAfterSeconds: e.retryAfterSeconds));
              a.error = friendlyError(e);
              if (a.key != null) heldKeys.add(a.key!);
            }
          } else {
            a.state = QueuedState.failed;
            a.error = friendlyError(e);
            a.nextAttemptAt = null;
            changed = true;
          }
        } on TimeoutException {
          // The request may well have landed. Count it so a step that always times out
          // does not stop every other job forever; the replay is a no-op if it did land.
          a.attempts++;
          if (a.attempts >= maxServerAttempts) {
            a.state = QueuedState.failed;
            a.error = 'The server kept timing out (gave up after ${a.attempts} tries). It may have been applied: check the job, then retry or discard.';
            a.nextAttemptAt = null;
            changed = true;
          } else {
            a.nextAttemptAt = clock().add(queueBackoff(a.attempts));
            a.error = kTimeoutMessage;
            if (a.key != null) heldKeys.add(a.key!);
          }
        } catch (e) {
          if (isNetworkError(e)) break; // still offline: nothing else will get through either
          a.state = QueuedState.failed;
          a.error = e.toString();
          changed = true;
        }
        // Persist after EVERY step so killing the app mid-sync cannot replay steps that already landed.
        await _save();
      }
    } finally {
      syncing = false;
      await _save();
      _schedule();
      if (changed) syncedTick++;
      notifyListeners();
      _syncDone?.complete();
      _syncDone = null;
    }
  }

  /// Give a failed action another go (e.g. after fixing the cause).
  Future<void> retry(String id) async {
    final a = _items.where((x) => x.id == id).firstOrNull;
    if (a == null) return;
    a.state = QueuedState.pending;
    a.error = null;
    a.attempts = 0;
    a.nextAttemptAt = null;
    await _save();
    _schedule();
    notifyListeners();
    await sync(force: true);
  }

  /// The user chose to send a write that was held too long: allow it to replay, then sync.
  Future<void> sendHeld(String id) async {
    final a = _items.where((x) => x.id == id).firstOrNull;
    if (a == null) return;
    a.heldForAccess = false;
    await _save();
    notifyListeners();
    await sync(force: true);
  }

  /// "Send all": every held write, however old.
  Future<void> sendAllHeld() async {
    for (final a in _items) {
      a.heldForAccess = false;
    }
    await _save();
    notifyListeners();
    await sync(force: true);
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
