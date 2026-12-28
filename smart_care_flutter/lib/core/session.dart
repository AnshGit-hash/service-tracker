import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show AppLifecycleState, WidgetsBinding, WidgetsBindingObserver;

import 'alerts.dart';
import 'api_client.dart';
import 'entitlements.dart';
import 'helpers.dart';
import 'local_cleanup.dart';
import 'modules.dart';
import 'offline_queue.dart';
import 'server_connect.dart';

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

  /// What the firm has switched on, cached per user and refreshed on launch,
  /// foreground, a changed version header and module/access errors (T-140).
  late final EntitlementsStore entitlementsStore = EntitlementsStore(api);

  /// Writes that couldn't reach the server (on-site status updates, ...).
  late final OfflineQueue queue = OfflineQueue(this);

  /// The signed-in user's notification inbox (served per user by the backend).
  late final AlertsStore alerts = AlertsStore(this);
  UserSession? user;
  bool restoring = true;

  /// Verifies company servers (certificate, host). Replaceable in tests.
  ServerConnector connector = ServerConnector();

  /// The verified company server this app talks to, or null for SaaS (the default).
  ConnectedServer? server;

  /// A lifetime firm's own server: single-firm rules apply (no firm picker, customer-only sign-up, firm branding).
  /// Set when the connected server answered with a certificate that no longer fits this company.
  /// The user is signed out and must reconnect.
  bool serverChanged = false;

  /// The connected server answered without a certificate (license lockout or being replaced). The
  /// session stays; screens show a neutral notice. Business calls answer 503 on their own.
  bool serverLicenseProblem = false;

  bool get isSingleFirm => server?.isSingleFirm ?? false;

  /// Whether the sign-in page offers customer sign-up (`customerSignup` from `/api/instance`; always on SaaS).
  bool get customerSignupOpen => server?.customerSignup ?? true;

  /// Public tracking page of the connected server (never a hard-coded SaaS URL when a company is connected).
  String get trackUrl => '${server?.publicUrl ?? ApiClient.defaultBaseUrl()}/track';

  bool get signedIn => user != null;

  AppSession() {
    api.onUnauthorized = _handleUnauthorized;
    api.onAccountInactive = _handleInactive;
    api.beforeWrite = _flushQueuedStepsFor;
    api.onEntitlementsVersion = entitlementsStore.noteServerVersion;
    api.onEntitlementError = entitlementsStore.noteErrorCode;
    entitlementsStore.addListener(_entitlementsChanged);
  }

  bool _wasHeld = false;

  void _entitlementsChanged() {
    final held = writesHeld;
    // Access is back: send what the queue kept while writes were held.
    if (_wasHeld && !held) unawaited(queue.sync());
    _wasHeld = held;
    notifyListeners();
  }

  /// Writes are not sent while the firm's access is view-only or ended: the
  /// offline queue keeps them and sends them when access is active again.
  bool get writesHeld => isReadOnly || isBlocked;

  /// The firm's entitlements, or null when the server sent none (an older
  /// server, or a role without them). Null means every module is on.
  Entitlements? get entitlements => entitlementsStore.value;

  /// True when the firm itself has module [key] on (unknown or unrestricted: on).
  bool moduleOn(String key) => entitlements?.isModuleOn(key) ?? !kOptInModules.contains(key);

  /// Whether the signed-in user can see and use module [key]: the firm has it
  /// on AND the user's own permissions allow it (US-010). Employee permission
  /// keys equal the module keys; modules without one are open to every role
  /// the app already shows them to, except the admin-only ones, which an
  /// employee never gets. Screens use this instead of `hasModuleAccess`.
  bool canUse(String key) {
    if (!moduleOn(key)) return false;
    final u = user;
    if (u == null) return true;
    if (u.role == 'employee' && kAdminOnlyModules.contains(key)) return false;
    final perm = permissionKeyFor(key);
    return perm == null || u.hasModuleAccess(perm);
  }

  /// The current access state; `active` when unknown.
  AccessState get accessState => entitlements?.state ?? AccessState.active;

  /// View-only period: create/edit actions should be hidden and writes held back.
  bool get isReadOnly => accessState == AccessState.readOnly;

  /// Access has ended: the app should return to the blocked screen.
  bool get isBlocked => accessState == AccessState.blocked;

  /// Banner content for grace / read-only / blocked, or null while active.
  AccessNotice? get accessNotice => entitlements?.notice;

  /// The firm's limit for [key] (a `LimitKey`), null = unlimited or unknown.
  int? limitOf(String key) => entitlements?.limitOf(key);

  /// Refetches the entitlements now (shares an in-flight request). Never throws.
  Future<void> refreshEntitlements() => entitlementsStore.refresh();

  _ResumeObserver? _resumeObserver;

  /// Foreground refresh. Registered lazily from [restore] because plain unit
  /// tests that build an [AppSession] have no widgets binding.
  void _watchLifecycle() {
    if (_resumeObserver != null) return;
    try {
      final o = _ResumeObserver(() {
        unawaited(entitlementsStore.refresh(ifOlderThan: const Duration(seconds: 10)));
        unawaited(_refreshServer());
      });
      WidgetsBinding.instance.addObserver(o);
      _resumeObserver = o;
    } catch (_) {
      // No binding (a pure unit test): there is no foreground to react to.
    }
  }

  @override
  void dispose() {
    final o = _resumeObserver;
    if (o != null) {
      try {
        WidgetsBinding.instance.removeObserver(o);
      } catch (_) {}
    }
    entitlementsStore.removeListener(_entitlementsChanged);
    entitlementsStore.dispose();
    super.dispose();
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
    if (!kDebugMode || server != null || u == null || !(u.isScheme('http') || u.isScheme('https')) || u.host.isEmpty) return;
    api.baseUrl = url.trim();
    await SessionStore.saveBaseUrl(api.baseUrl);
  }

  /// A connected company server is remembered by [ServerStore], never as a debug "override".
  String get _persistedBaseUrl => server != null ? ApiClient.defaultBaseUrl() : api.baseUrl;

  /// How many stored unsent changes connecting to [s] would discard (0 when it is the same company
  /// as last time, so nothing is wiped).
  Future<int> unsentLostByConnecting(ConnectedServer s) async {
    if (await ServerStore.lastLid() == s.lid) return 0;
    return OfflineQueue.storedCount();
  }

  /// Starts using a server that [connector] has just verified. Only while signed out.
  Future<void> connectServer(ConnectedServer s) async {
    if (signedIn) throw StateError('Sign out before connecting to another company.');
    // Another company than the last one: its unsent work and caches must not carry over.
    final previous = await ServerStore.lastLid();
    if (previous != s.lid) {
      await OfflineQueue.wipeStored();
      await EntitlementsCache.removeAll();
    }
    api.useVerifiedServer(s.serverUrl);
    await ServerStore.save(s);
    serverChanged = false;
    serverLicenseProblem = false;
    await SessionStore.saveBaseUrl(ApiClient.defaultBaseUrl()); // drops any debug override
    server = s;
    notifyListeners();
  }

  /// "Switch company": signs out, wipes the offline queue and every cache and file of the old
  /// company, forgets the server and goes back to SaaS (the default).
  Future<void> switchCompany() async {
    await logout(wipeQueue: true);
    await EntitlementsCache.removeAll();
    await ServerStore.clear();
    await ServerStore.forgetLastLid();
    await SessionStore.saveBaseUrl(ApiClient.defaultBaseUrl());
    api.baseUrl = ApiClient.defaultBaseUrl();
    server = null;
    serverChanged = false;
    serverLicenseProblem = false;
    notifyListeners();
  }

  /// "Reconnect" after a changed server: forgets the server and its changed state and goes back to
  /// SaaS, but wipes nothing. Unsent work is kept (and the last company remembered), so reconnecting
  /// to the same company keeps it, and only [connectServer] discards it, after a confirmation, for another one.
  Future<void> beginReconnect() async {
    await ServerStore.clear();
    await SessionStore.saveBaseUrl(ApiClient.defaultBaseUrl());
    api.baseUrl = ApiClient.defaultBaseUrl();
    server = null;
    serverChanged = false;
    serverLicenseProblem = false;
    notifyListeners();
  }

  /// Quietly refreshes the remembered server's certificate and branding. Offline or any failure
  /// keeps the cached copy.
  @visibleForTesting
  Future<void> refreshServerForTest() => _refreshServer();

  Future<void> _refreshServer() async {
    final current = server;
    if (current == null) return;
    try {
      final fresh = await connector.refresh(current);
      if (server == null || server!.serverUrl != current.serverUrl) return;
      await ServerStore.save(fresh);
      server = fresh;
      serverLicenseProblem = false;
      notifyListeners();
    } on ServerLicenseProblemException {
      // No certificate: a license lockout, not a different server. Keep the session and the cached certificate.
      if (!serverLicenseProblem) {
        serverLicenseProblem = true;
        notifyListeners();
      }
    } on ServerChangedException {
      // A live answer says this is no longer the company that was connected: stop using it, and remember that.
      await ServerStore.markChanged();
      serverChanged = true;
      await logout(wipeQueue: false); // keeps unsent work; the token is never sent on
      notifyListeners();
    } catch (_) {
      // Offline or any network failure: the cached, verified record stays (offline grace).
    }
  }

  final ValueNotifier<ToastRequest?> toast = ValueNotifier(null);
  void showToast(String message, {bool error = false}) {
    toast.value = ToastRequest(message, error: error);
  }

  Future<void> restore() async {
    unawaited(LocalCleanup.clearOldExports());
    var stored = await SessionStore.load();
    // A remembered company server is re-verified from its stored certificate (no network needed).
    // If it no longer verifies, the saved sign-in belonged to it, so it is dropped rather than
    // sent to another server.
    final remembered = await ServerStore.load();
    server = remembered == null ? null : await connector.reverify(remembered);
    if (server != null && await ServerStore.isChanged()) {
      // A live answer earlier said this is no longer the company. No sign-in, and nothing is sent to
      // the host, until the user reconnects and the certificate verifies live.
      serverChanged = true;
      stored = (token: null, user: null, baseUrl: null);
      await SessionStore.clear();
      api.baseUrl = ApiClient.defaultBaseUrl();
    } else if (server != null) {
      api.useVerifiedServer(server!.serverUrl);
    } else {
      if (remembered != null || await ServerStore.exists()) {
        await ServerStore.clear();
        await SessionStore.clear();
        // Its unsent work must never be replayed to another company that is connected later.
        // (No UI choice exists at start-up, so this is logged.)
        debugPrint('restore: remembered server dropped; wiping ${await OfflineQueue.storedCount()} stored unsent change(s).');
        await OfflineQueue.wipeStored();
        await EntitlementsCache.removeAll();
        stored = (token: null, user: null, baseUrl: null);
      }
      // Release: always production (the stored override is only read in debug).
      api.baseUrl = stored.baseUrl ?? ApiClient.defaultBaseUrl();
    }
    if (stored.token != null && stored.token!.isNotEmpty && stored.user != null) {
      api.token = stored.token;
      user = UserSession.fromJson(stored.user!);
      _expiredHandled = false;
      await queue.load(user!.id);
      await entitlementsStore.load(user!.id); // cached copy first, so offline start-up knows the modules
      unawaited(alerts.load(user!.id)); // fills in when the network answers; never blocks start-up
      unawaited(entitlementsStore.refresh());
    }
    if (server != null && !serverChanged) unawaited(_refreshServer());
    _watchLifecycle();
    restoring = false;
    notifyListeners();
  }

  /// [entitlements] is the login response's `entitlements` object. When omitted
  /// the one the [ApiClient] kept from the login call is used; when the server
  /// sent none, every module counts as on.
  Future<void> saveSession(String token, Map<String, dynamic> rawUser, {Map<String, dynamic>? entitlements}) async {
    final rawEntitlements = entitlements ?? api.takeLoginEntitlements();
    api.token = token;
    await SessionStore.save(token: token, user: rawUser, baseUrl: _persistedBaseUrl);
    user = UserSession.fromJson(rawUser);
    _expiredHandled = false;
    // Each account's unsent queue stays under its own key and is restored when they sign back in.
    await queue.load(user!.id);
    await entitlementsStore.applyLogin(user!.id, rawEntitlements);
    unawaited(alerts.load(user!.id));
    notifyListeners();
  }

  /// Updates the in-memory session (e.g. after a profile edit) without a
  /// fresh login. Also re-persists it so a relaunch reflects the change.
  Future<void> refreshUser(UserSession updated) async {
    user = updated;
    if (api.token != null) {
      await SessionStore.save(token: api.token!, user: updated.toJson(), baseUrl: _persistedBaseUrl);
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
    entitlementsStore.reset(wipeCache: wipeQueue, notify: false); // the notify below covers it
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

/// Tells [AppSession] when the app comes back to the foreground.
class _ResumeObserver with WidgetsBindingObserver {
  _ResumeObserver(this._onResume);
  final void Function() _onResume;

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _onResume();
  }
}
