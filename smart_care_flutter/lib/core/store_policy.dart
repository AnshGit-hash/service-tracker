import 'dart:io' show Platform;

/// App Store guideline 3.1.1: the iOS build must not offer business account
/// registration or show/handle a firm's subscription (plan, renewal date,
/// payment history, overdue notices). Firms are onboarded and billed outside
/// the app; on iOS they only sign in. Android keeps the full behaviour.
final bool hideBusinessSubscriptionUi = Platform.isIOS;
