import 'dart:io' show Platform;

/// App Store guideline 3.1.1: the iOS build must not offer business account
/// registration or show/handle a firm's subscription (plan, renewal date,
/// payment history, overdue notices). Firms are onboarded and billed outside
/// the app; on iOS they only sign in.
///
/// Firm users (admins, employees, engineers) see none of that on either store
/// any more: modules and access come from the entitlements (`core/entitlements.dart`)
/// and show neutral wording only. This flag now only covers business sign-up and
/// the master-admin (Founder) screens, which stay Android-only.
final bool hideBusinessSubscriptionUi = Platform.isIOS;
