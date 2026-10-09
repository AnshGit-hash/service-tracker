import 'dart:async';

import 'package:flutter/foundation.dart';

import 'alerts.dart';
import 'api_client.dart';
import 'helpers.dart';
import 'local_cleanup.dart';
import 'offline_queue.dart';

/// A queued toast/snackbar request — lets any part of the app (including
/// deep inside a sheet with no direct BuildContext) surface feedback via
/// the session instead of threading a callback everywhere.
class ToastRequest {
  ToastRequest(this.message, {this.error = false});
  final String message;
  final bool error;
}

/// Single source of truth for auth/session state, provided at the app root
/// via `provider` so screens don't need `api`/`session` threaded through
/// every constructor (the original app's approach). Restore/save/clear
/// logic is unchanged from the original `_SmartCareAppState`.
class AppSession extends ChangeNotifier {
  final ApiClient api = ApiClient();

  /// Writes that couldn't reach the server (on-site status updates, ...).
  late final OfflineQueue queue = OfflineQueue(this);

  /// The signed-in user's notification inbox (served per user by the backend).
  late final AlertsStore alerts = AlertsStore(this);
  UserSession? user;
  bool restoring = true;

  bool get signedIn => user != null;

  AppSession() {
    api.onUnauthorized = _handleUnauthorized;
    api.onAccountInactive = _handleInactive;
    api.beforeWrite = _flushQueuedStepsFor;
  }

  // Guards against every in-flight request that was riding the same dead
  // token calling this at once (each just throws its own ApiException
  // afterward, same as before — this only makes sure logout/the toast fire
  // once instead of once per request).
  bool _expiredHandled = false;

  void _handleUnauthorized() {
    if (_expiredHandled) return;
    _expiredHandled = true;
    showToast('Your session has expired. Please sign in again.', error: true);
    // Involuntary sign-out: keep unsent queued work for this user so signing
    // back in resumes it instead of silently losing it.
    logout(wipeQueue: false);
  }

  /// A direct (non-queued) write on an on-site ticket must not overtake steps
  /// the engineer made offline and that are still waiting: send those first, or
  /// stop with a clear message if they can't be sent yet.
  Future<void> _flushQueuedStepsFor(String method, String path) async {
    final m = RegExp(r'^/api/on-site/requests/([^/?]+)').firstMatch(path);
    if (m == null) return;
    final key = Uri.decodeComponent(m.group(1)!);
    if (!queue.hasPending(key)) return;
    if (!await queue.flushFor(key)) {
      throw ApiException("This job has offline changes that haven't been sent yet. Please try again once you're back online.", 0);
    }
  }

  void _handleInactive() {
    if (_expiredHandled) return;
    _expiredHandled = true;
    showToast('Your account has been deactivated. Contact your administrator.', error: true);
    logout(); // wipes the queue and cached files: this account may no longer use the app
  }

  /// Debug builds only: point every screen (sign-in, OTP, forgot password, track, register)
  /// at another server straight away and remember it across sign-outs.
  Future<void> setServerOverride(String url) async {
    final u = Uri.tryParse(url.trim());
    if (!kDebugMode || u == null || !(u.isScheme('http') || u.isScheme('https')) || u.host.isEmpty) return;
    api.baseUrl = url.trim();
    await SessionStore.saveBaseUrl(api.baseUrl);
  }

  final ValueNotifier<ToastRequest?> toast = ValueNotifier(null);
  void showToast(String message, {bool error = false}) {
    toast.value = ToastRequest(message, error: error);
  }

  Future<void> restore() async {
    unawaited(LocalCleanup.clearOldExports());
    final stored = await SessionStore.load();
    api.baseUrl = stored.baseUrl ?? ApiClient.defaultBaseUrl(); // release: always production
    if (stored.token != null && stored.token!.isNotEmpty && stored.user != null) {
      api.token = stored.token;
      user = UserSession.fromJson(stored.user!);
      _expiredHandled = false;
      await queue.load(user!.id);
      unawaited(alerts.load(user!.id)); // fills in when the network answers; never blocks start-up
    }
    restoring = false;
    notifyListeners();
  }

  Future<void> saveSession(String token, Map<String, dynamic> rawUser) async {
    api.token = token;
    await SessionStore.save(token: token, user: rawUser, baseUrl: api.baseUrl);
    user = UserSession.fromJson(rawUser);
    _expiredHandled = false;
    // Each account's unsent queue stays under its own key and is restored when they sign back in.
    await queue.load(user!.id);
    unawaited(alerts.load(user!.id));
    notifyListeners();
  }

  /// Updates the in-memory session (e.g. after a profile edit) without a
  /// fresh login. Also re-persists it so a relaunch reflects the change.
  Future<void> refreshUser(UserSession updated) async {
    user = updated;
    if (api.token != null) {
      await SessionStore.save(token: api.token!, user: updated.toJson(), baseUrl: api.baseUrl);
    }
    notifyListeners();
  }

  /// Generic authenticated mutation + toast, for screens that don't own a
  /// shared data cache (e.g. engineer/service-centre screens, which don't
  /// need the firm-wide `FirmData` — see `FirmData.send` for the
  /// list-refreshing sibling used by the firmAdmin/employee dashboard).
  Future<bool> send(String method, String path, {Object? body, String? success}) async {
    try {
      await api.request(method, path, body: body);
      if (success != null) showToast(success);
      return true;
    } catch (e) {
      showToast(friendlyError(e), error: true);
      return false;
    }
  }

  /// Signs out. By default (explicit sign-out) it also deletes the offline
  /// queue and the cached / exported files on the device; callers should have
  /// warned the user about unsynced items first (see [confirmSignOut]). An
  /// involuntary sign-out (expired session) passes `wipeQueue: false`.
  Future<void> logout({bool wipeQueue = true}) async {
    api.token = null;
    user = null;
    queue.reset();
    alerts.reset();
    // Tell the UI right away: nothing may build against a half signed-out
    // session while the (async) storage and file cleanup below runs.
    notifyListeners();
    await SessionStore.clear();
    if (wipeQueue) await OfflineQueue.wipeStored();
    await LocalCleanup.clearTemp();
  }
}
