import 'package:flutter/material.dart';

import 'api_client.dart';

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
  UserSession? user;
  bool restoring = true;

  bool get signedIn => user != null;

  final ValueNotifier<ToastRequest?> toast = ValueNotifier(null);
  void showToast(String message, {bool error = false}) {
    toast.value = ToastRequest(message, error: error);
  }

  Future<void> restore() async {
    final stored = await SessionStore.load();
    api.baseUrl = stored.baseUrl ?? ApiClient.defaultBaseUrl();
    if (stored.token != null && stored.token!.isNotEmpty && stored.user != null) {
      api.token = stored.token;
      user = UserSession.fromJson(stored.user!);
    }
    restoring = false;
    notifyListeners();
  }

  Future<void> saveSession(String token, Map<String, dynamic> rawUser) async {
    api.token = token;
    await SessionStore.save(token: token, user: rawUser, baseUrl: api.baseUrl);
    user = UserSession.fromJson(rawUser);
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
      showToast(e.toString(), error: true);
      return false;
    }
  }

  Future<void> logout() async {
    api.token = null;
    await SessionStore.clear();
    user = null;
    notifyListeners();
  }
}
