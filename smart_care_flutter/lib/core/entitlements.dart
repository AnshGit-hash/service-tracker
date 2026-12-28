/// What the signed-in user's organization has switched on, plus the access
/// state, cached per user so offline screens keep working.
///
/// Contract: docs/API.md "LIC API changes" L1 (login `entitlements`,
/// `GET /api/me/entitlements`, `X-SC-Entitlements-Version`) and
/// ARCHITECTURE P2.3.7 / P2.3.8.
///
/// Wording rule (App Store guideline 3.1.1): nothing in this file, or any
/// string it produces, may mention a plan, price, upgrade, renewal or purchase.
/// The parser deliberately ignores the server's `plan` and `license` fields.
library;

import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';
import 'modules.dart';

/// Where the server's entitlements answer lives.
const String kEntitlementsPath = '/api/me/entitlements';

/// Neutral, store-safe wording, identical on iOS and Android (PRD US-002).
class EntitlementMessages {
  static const featureDisabled = 'This feature is not available for your organization. Please contact your administrator.';
  static const limitReached = 'Your organization has reached its limit. Existing records can still be updated. Please ask your administrator.';
  static const readOnly = "Your organization's access is read-only. You can view and export records. Please contact your administrator.";
  static const blocked = "Your organization's access has ended. Please contact your administrator.";
  static const setupRequired = 'This server has not been set up yet.';
  static const licenseProblem = "This company's SmartCare is not available right now. Please contact your administrator.";
  static const notFound = 'Not found.';

  /// Banner copy for each access state (DESIGN 5.8 items 5-7).
  static const graceTitle = 'Access ends soon';
  static const readOnlyTitle = 'View only';
  static const readOnlyBanner = "Your organization's access is limited right now. You can view and share, but not add or change.";
  static const readOnlyAction = 'View only. This action is not available right now.';
  static const blockedTitle = 'Access has ended';

  /// No date on mobile: App Store guideline 3.1.1 and PRD US-002 keep expiry detail off firm users' screens.
  static const graceBanner = 'Some features may become view-only soon. Please contact your administrator.';
}

/// The text to show for a server error [code], or null when the server's own
/// text is fine. Only the access and module codes are rewritten; the result
/// never contains "account is inactive", which [ApiClient] treats as a forced
/// sign-out.
String? neutralMessageForCode(String? code, {String? serverMessage}) {
  switch (code) {
    case 'FEATURE_DISABLED':
      return EntitlementMessages.featureDisabled;
    case 'ACCESS_READ_ONLY':
      return EntitlementMessages.readOnly;
    case 'ACCESS_BLOCKED':
      return EntitlementMessages.blocked;
    case 'SETUP_REQUIRED':
      return EntitlementMessages.setupRequired;
    case 'LICENSE_INVALID':
      return EntitlementMessages.licenseProblem; // never show reason codes on mobile
    case 'EDITION_NOT_AVAILABLE':
      return EntitlementMessages.notFound;
    case 'LIMIT_REACHED':
      // The server text carries the number and resource ("... limit of 2 employees ...").
      final s = serverMessage?.trim();
      return (s == null || s.isEmpty) ? EntitlementMessages.limitReached : null;
  }
  return null;
}

/// True for the codes after which the cached entitlements are probably stale.
bool isEntitlementStateCode(String? code) => code == 'FEATURE_DISABLED' || code == 'ACCESS_READ_ONLY' || code == 'ACCESS_BLOCKED';

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/// `2026-12-13` to `13 Dec 2026` (business dates are already India-local); null when unparseable.
String? formatAccessDate(String? ymd) {
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(ymd ?? '');
  if (m == null) return null;
  final month = int.parse(m.group(2)!);
  if (month < 1 || month > 12) return null;
  return '${int.parse(m.group(3)!)} ${_months[month - 1]} ${m.group(1)}';
}

enum AccessState { active, grace, readOnly, blocked }

AccessState _accessStateFrom(Object? raw) {
  for (final s in AccessState.values) {
    if (s.name == raw) return s;
  }
  return AccessState.active; // unknown or missing: never lock anyone out on a guess
}

class AccessInfo {
  const AccessInfo({this.state = AccessState.active, this.expiresOn, this.graceEndsOn, this.readOnlyEndsOn});
  final AccessState state;
  final String? expiresOn;
  final String? graceEndsOn;
  final String? readOnlyEndsOn;

  factory AccessInfo.fromJson(Object? json) {
    if (json is! Map) return const AccessInfo();
    return AccessInfo(
      state: _accessStateFrom(json['state']),
      expiresOn: json['expiresOn']?.toString(),
      graceEndsOn: json['graceEndsOn']?.toString(),
      readOnlyEndsOn: json['readOnlyEndsOn']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
    'state': state.name,
    'expiresOn': ?expiresOn,
    'graceEndsOn': ?graceEndsOn,
    'readOnlyEndsOn': ?readOnlyEndsOn,
  };
}

/// How the server applies entitlements: `on`, `shadow` (logs only) or `off`.
/// Missing means modules `shadow`, limits `on` (the contract defaults).
class EnforcementModes {
  const EnforcementModes({this.modules = 'shadow', this.limits = 'on'});
  final String modules;
  final String limits;

  factory EnforcementModes.fromJson(Object? json) {
    if (json is! Map) return const EnforcementModes();
    String mode(Object? v, String fallback) => v is String && const ['on', 'shadow', 'off'].contains(v) ? v : fallback;
    return EnforcementModes(modules: mode(json['modules'], 'shadow'), limits: mode(json['limits'], 'on'));
  }

  Map<String, dynamic> toJson() => {'modules': modules, 'limits': limits};
}

class EntitlementsBranding {
  const EntitlementsBranding({this.firmName, this.logoUrl, this.poweredBy = true});
  final String? firmName;
  final String? logoUrl;
  final bool poweredBy;

  factory EntitlementsBranding.fromJson(Object? json) {
    if (json is! Map) return const EntitlementsBranding();
    return EntitlementsBranding(
      firmName: json['firmName']?.toString(),
      logoUrl: json['logoUrl']?.toString(),
      poweredBy: json['poweredBy'] != false,
    );
  }

  Map<String, dynamic> toJson() => {'firmName': firmName, 'logoUrl': logoUrl, 'poweredBy': poweredBy};
}

/// A neutral notice for the current access state, for banners (T-141).
class AccessNotice {
  const AccessNotice(this.state, this.title, this.message);
  final AccessState state;
  final String title;
  final String message;
}

/// The effective entitlements of the signed-in user's firm.
///
/// A missing `modules` map (customer, service center, an older server) means
/// nothing is restricted: [isModuleOn] answers true for every key.
class Entitlements {
  const Entitlements({
    this.edition = 'saas',
    this.firmId,
    this.version = '',
    this.modules = const {},
    this.limits = const {},
    this.access = const AccessInfo(),
    this.setupNeeded = const [],
    this.branding = const EntitlementsBranding(),
    this.enforcement = const EnforcementModes(),
    this.masterOverride = false,
    this.monthlyRequestsUsed,
  });

  final String edition;
  final String? firmId;

  /// Opaque change marker, compared with the `X-SC-Entitlements-Version` header.
  final String version;
  final Map<String, bool> modules;

  /// `null` = unlimited; a missing key is unlimited too.
  final Map<String, int?> limits;
  final AccessInfo access;

  /// Single-firm only: licensed modules whose integration is not set up yet.
  final List<String> setupNeeded;
  final EntitlementsBranding branding;

  /// How the server enforces modules and limits/lifecycle (see [EnforcementModes]).
  final EnforcementModes enforcement;

  /// A Founder signed in as this user: the server skips the lifecycle for them.
  final bool masterOverride;

  /// Service requests used this month (`usage.monthlyServiceRequests`), or null when the server sent none.
  /// Display only: the server enforces the limit, so a missing value never blocks anything.
  final int? monthlyRequestsUsed;

  /// Whether the server actually refuses writes for view-only / ended access: limits enforcement is
  /// `on` and nobody is signed in with a master override. Otherwise the app must not hold or block
  /// what the server would allow.
  bool get accessEnforced => enforcement.limits == 'on' && !masterOverride;

  /// Nothing restricted, as with a server that sends no entitlements.
  static const Entitlements unrestricted = Entitlements();

  /// Unknown module keys, and a missing map, count as on: only an explicit
  /// `false` from the server hides a module. An opt-in module needs an explicit `true`.
  bool isModuleOn(String key) => modules[key] ?? !kOptInModules.contains(key);

  int? limitOf(String key) => limits[key];

  /// The access state the app acts on: the server's, but `active` while the server is not enforcing it.
  AccessState get state => accessEnforced ? access.state : AccessState.active;
  bool get isReadOnly => state == AccessState.readOnly;
  bool get isBlocked => state == AccessState.blocked;
  bool get isGrace => state == AccessState.grace;

  /// Banner content for grace, read-only and blocked; null while active.
  AccessNotice? get notice {
    switch (state) {
      case AccessState.active:
        return null;
      case AccessState.grace:
        return AccessNotice(AccessState.grace, EntitlementMessages.graceTitle, EntitlementMessages.graceBanner);
      case AccessState.readOnly:
        return const AccessNotice(AccessState.readOnly, EntitlementMessages.readOnlyTitle, EntitlementMessages.readOnlyBanner);
      case AccessState.blocked:
        return const AccessNotice(AccessState.blocked, EntitlementMessages.blockedTitle, EntitlementMessages.blocked);
    }
  }

  factory Entitlements.fromJson(Map<String, dynamic> json) {
    final modules = <String, bool>{};
    final rawModules = json['modules'];
    if (rawModules is Map) {
      rawModules.forEach((k, v) {
        // Keys from a newer registry are ignored (P2.1.1).
        if (isKnownModule('$k') && v is bool) modules['$k'] = v;
      });
    }
    final limits = <String, int?>{};
    final rawLimits = json['limits'];
    if (rawLimits is Map) {
      rawLimits.forEach((k, v) {
        if (kLimitKeys.contains('$k')) limits['$k'] = v is num ? v.toInt() : null;
      });
    }
    final setup = json['setupNeeded'];
    return Entitlements(
      edition: '${json['edition'] ?? 'saas'}',
      firmId: json['firmId']?.toString(),
      version: '${json['version'] ?? ''}',
      modules: modules,
      limits: limits,
      access: AccessInfo.fromJson(json['access']),
      setupNeeded: setup is List ? [for (final s in setup) if (isKnownModule('$s')) '$s'] : const [],
      branding: EntitlementsBranding.fromJson(json['branding']),
      enforcement: EnforcementModes.fromJson(json['enforcement']),
      masterOverride: json['masterOverride'] == true,
      monthlyRequestsUsed: _usedFrom(json['usage'] is Map ? (json['usage'] as Map)['monthlyServiceRequests'] : null),
    );
  }

  static int? _usedFrom(Object? v) {
    if (v is num) return v.toInt();
    if (v is Map && v['used'] is num) return (v['used'] as num).toInt();
    return null;
  }

  /// Our own cache format (a subset of the server shape, so [fromJson] reads it back).
  Map<String, dynamic> toJson() => {
    'edition': edition,
    'firmId': firmId,
    'version': version,
    'modules': modules,
    'limits': limits,
    'access': access.toJson(),
    'setupNeeded': setupNeeded,
    'branding': branding.toJson(),
    'enforcement': enforcement.toJson(),
    'masterOverride': masterOverride,
    if (monthlyRequestsUsed != null) 'usage': {'monthlyServiceRequests': monthlyRequestsUsed},
  };
}

/// Per-user on-device copy, so a cold start with no signal still knows which
/// modules to show. Not secret (module switches and the firm name), so plain
/// preferences are enough.
class EntitlementsCache {
  static String _key(String userId) => 'entitlements_v1_$userId';

  static Future<void> save(String userId, Entitlements e) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key(userId), jsonEncode({'fetchedAt': DateTime.now().toUtc().toIso8601String(), 'data': e.toJson()}));
  }

  static Future<Entitlements?> load(String userId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key(userId));
    if (raw == null) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map && decoded['data'] is Map) {
        return Entitlements.fromJson(Map<String, dynamic>.from(decoded['data'] as Map));
      }
    } catch (_) {
      // Corrupt copy: forget it and fall back to a fresh fetch.
      await prefs.remove(_key(userId));
    }
    return null;
  }

  static Future<void> remove(String userId) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key(userId));
  }

  /// Every user's copy (used by "Switch company": nothing of the old company may stay).
  static Future<void> removeAll() async {
    final prefs = await SharedPreferences.getInstance();
    for (final k in prefs.getKeys().where((k) => k.startsWith('entitlements_v1_')).toList()) {
      await prefs.remove(k);
    }
  }
}

/// Holds the current user's [Entitlements] and keeps them fresh.
///
/// Refresh triggers (all end in [refresh]):
///  - app launch: `AppSession.restore` after loading the cache;
///  - app foreground: `AppSession` lifecycle observer;
///  - a changed `X-SC-Entitlements-Version` header on any authenticated
///    response: [noteServerVersion], wired by `AppSession` to [ApiClient];
///  - a `FEATURE_DISABLED` (or read-only / blocked) error: [noteErrorCode].
/// A failed refresh (offline, timeout, 5xx) keeps the cached copy.
class EntitlementsStore extends ChangeNotifier {
  EntitlementsStore(this._api);
  final ApiClient _api;

  /// Minimum gap between header-triggered refreshes, so a server whose header
  /// and body disagree can never cause a request loop.
  static const headerRefreshGap = Duration(seconds: 5);

  @visibleForTesting
  DateTime Function() clock = DateTime.now;

  Entitlements? _value;
  String? _userId;
  Future<void>? _inFlight;
  String? _handledVersion;
  DateTime? _lastAttempt;
  DateTime? _lastFetched;
  bool _unsupported = false;

  /// Null until known, or when the server sends none (then everything is on).
  Entitlements? get value => _value;
  bool get hasValue => _value != null;

  /// Reads the cached copy for [userId] (no network). Call before the first screen builds.
  Future<void> load(String userId) async {
    _userId = userId;
    _unsupported = false;
    _handledVersion = null;
    _lastFetched = null;
    _value = await EntitlementsCache.load(userId);
    // Another user may have signed in while the cache was read.
    if (_userId != userId) return;
    notifyListeners();
  }

  /// Takes the `entitlements` object of a login response. Null means the
  /// server sent none (an older server): everything stays on.
  Future<void> applyLogin(String userId, Map<String, dynamic>? raw) async {
    _userId = userId;
    _unsupported = false;
    _handledVersion = null;
    if (raw == null) {
      // An older server (or a role without entitlements): forget any stale copy.
      _value = null;
      await EntitlementsCache.remove(userId);
      notifyListeners();
      return;
    }
    final e = Entitlements.fromJson(raw);
    _value = e;
    _lastFetched = clock();
    notifyListeners();
    await EntitlementsCache.save(userId, e);
  }

  /// Fetches `GET /api/me/entitlements`. Concurrent calls share one request.
  /// With [ifOlderThan], does nothing when the data was fetched more recently.
  Future<void> refresh({Duration? ifOlderThan}) {
    if (_userId == null || _api.token == null || _unsupported) return Future.value();
    final last = _lastFetched;
    if (ifOlderThan != null && last != null && clock().difference(last) < ifOlderThan) return Future.value();
    return _inFlight ??= _fetch().whenComplete(() => _inFlight = null);
  }

  Future<void> _fetch() async {
    final uid = _userId;
    final token = _api.token;
    _lastAttempt = clock();
    try {
      final res = await _api.request('GET', kEntitlementsPath, timeout: const Duration(seconds: 15));
      if (uid != _userId || token != _api.token) return; // signed out or switched meanwhile
      final data = res.data;
      if (data is! Map) return;
      final e = Entitlements.fromJson(Map<String, dynamic>.from(data));
      _lastFetched = clock();
      _handledVersion = e.version;
      if (!_sameAs(e)) {
        _value = e;
        notifyListeners();
      }
      await EntitlementsCache.save(uid!, e);
    } on ApiException catch (e) {
      if (uid != _userId) return;
      if (e.statusCode == 404) {
        // An older server without the endpoint: everything on, and stop asking this session.
        _unsupported = true;
        if (_value != null) {
          _value = null;
          notifyListeners();
          await EntitlementsCache.remove(uid!);
        }
      } else {
        _handledVersion = null; // let the next header try again
      }
    } catch (_) {
      _handledVersion = null; // offline or timed out: keep the cached copy
    }
  }

  bool _sameAs(Entitlements e) => _value != null && jsonEncode(_value!.toJson()) == jsonEncode(e.toJson());

  /// An authenticated response carried `X-SC-Entitlements-Version: [version]`.
  void noteServerVersion(String version) {
    if (_userId == null || version.isEmpty) return;
    if (version == _value?.version || version == _handledVersion) return;
    final last = _lastAttempt;
    if (last != null && clock().difference(last) < headerRefreshGap) return;
    _handledVersion = version;
    unawaited(refresh());
  }

  /// A request failed with [code]; the cached switches may be out of date.
  void noteErrorCode(String? code) {
    if (isEntitlementStateCode(code)) unawaited(refresh());
  }

  /// Drops the in-memory copy on sign-out. With [wipeCache] the stored copy goes too.
  /// [notify] false lets the caller send its own single notification.
  void reset({bool wipeCache = false, bool notify = true}) {
    final uid = _userId;
    _userId = null;
    _value = null;
    _inFlight = null;
    _handledVersion = null;
    _lastFetched = null;
    _lastAttempt = null;
    _unsupported = false;
    if (wipeCache && uid != null) unawaited(EntitlementsCache.remove(uid));
    if (notify) notifyListeners();
  }
}
