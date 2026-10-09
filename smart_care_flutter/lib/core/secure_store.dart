import 'dart:io' show Platform;

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Thin wrapper over the platform keystore (iOS Keychain, Android Keystore
/// backed storage). If the keystore is unavailable (unit tests, a broken
/// keystore) values live in memory for the process only: they are never
/// written to plaintext storage as a fallback.
class SecureStore {
  static const _storage = FlutterSecureStorage(
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
  );
  static final Map<String, String> _memory = {};

  /// `flutter test` has no keystore (and its platform channels never answer under
  /// the widget-test clock), so tests keep values in memory.
  static final bool _memoryOnly = Platform.environment.containsKey('FLUTTER_TEST');

  static Future<String?> read(String key) async {
    if (_memoryOnly) return _memory[key];
    try {
      return await _storage.read(key: key) ?? _memory[key];
    } catch (_) {
      return _memory[key];
    }
  }

  static Future<void> write(String key, String value) async {
    if (_memoryOnly) {
      _memory[key] = value;
      return;
    }
    try {
      await _storage.write(key: key, value: value);
      _memory.remove(key);
    } catch (_) {
      _memory[key] = value;
    }
  }

  static Future<void> delete(String key) async {
    _memory.remove(key);
    if (_memoryOnly) return;
    try {
      await _storage.delete(key: key);
    } catch (_) {}
  }

  static void resetForTests() => _memory.clear();
}
