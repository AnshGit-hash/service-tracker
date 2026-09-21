import 'serial_ocr.dart';

/// Gathers the barcodes seen inside the scan frame over a moment, so a sticker with several barcodes
/// (serial number, model, MAC address ...) is not settled by whichever one the camera happened to
/// decode first.
class BarcodeCollector {
  final _counts = <String, int>{};
  final _formats = <String, String>{};

  /// Notes a barcode read from the camera. Blank values are ignored.
  void add(String? value, {String? format}) {
    final v = (value ?? '').trim();
    if (v.isEmpty) return;
    _counts[v] = (_counts[v] ?? 0) + 1;
    if (format != null && format.isNotEmpty) _formats[v] = format;
  }

  bool get isEmpty => _counts.isEmpty;

  /// How many different barcodes were seen.
  int get length => _counts.length;

  /// The barcode, when exactly one was seen; null when none or several.
  String? get single => _counts.length == 1 ? _counts.keys.first : null;

  String? formatOf(String value) => _formats[value];

  /// Every distinct barcode, the likeliest serial number first. Ties keep the order they were seen in.
  List<String> ranked() {
    final seen = _counts.keys.toList();
    final index = {for (var i = 0; i < seen.length; i++) seen[i]: i};
    seen.sort((a, b) {
      final byLikelihood = serialLikelihood(b).compareTo(serialLikelihood(a));
      if (byLikelihood != 0) return byLikelihood;
      final byCount = _counts[b]!.compareTo(_counts[a]!);
      return byCount != 0 ? byCount : index[a]!.compareTo(index[b]!);
    });
    return seen;
  }

  void clear() {
    _counts.clear();
    _formats.clear();
  }
}
