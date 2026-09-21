/// Picking a serial number out of what text recognition read off a label.
///
/// A label carries much more than the serial number (model, ratings, dates, "Made in ..."), and OCR
/// returns all of it as lines. [serialCandidates] ranks what looks like a serial number, best first,
/// so the app can offer the likely ones and let the user tap the right one or fix a character.
library;

/// A label word that introduces the serial number: `S/N`, `SN`, `S.N.`, `Serial`, `Serial No.`, `Sr No`.
final _label = RegExp(r'(?:\bs\s*[/\\.\-]?\s*n\b|\bs\s*/\s*no\b|\bserial\b(?:\s*(?:no|num|number|#)\b\.?)?|\bsr\.?\s*(?:no|number)\b\.?)\s*[:#.\-]?\s*(.*)$', caseSensitive: false);

/// Lines that describe something else on the label: their tokens are less likely to be the serial number.
final _notSerialLine = RegExp(r'\b(model|mfg|mfd|manufactur\w*|marketed|serviced|date|made\s+in|rating|input|output|power|warning|caution|fcc|ce\b|rohs|mac|imei|ssid|password|pass|helpline|phone|tel|call|toll|customer\s+care|www|http|email|website|mrp|price|quantity|qty|description)\b', caseSensitive: false);

final _date = RegExp(r'^(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\d{4}[/.\-]\d{1,2}[/.\-]\d{1,2})$');
final _rating = RegExp(r'^(?:DC|AC)?\d+(?:\.\d+)?(?:V|A|W|MA|HZ|VDC|VAC|KG|MM|CM)$', caseSensitive: false);

/// An Indian mobile / helpline number, with or without the country code: printed on labels, never the serial.
final _phone = RegExp(r'^(?:\+?91[-\s]?|0)?[6-9]\d{9}$');

/// What separates two words on a label: spaces, but also the colon in "Model:ZL-NU208UGFS-AI".
final _separators = RegExp(r'[\s:;,|]+');

/// A pipe between letters or digits is a capital I that OCR drew as a bar (`BA|26961`): it is part of
/// the serial number, not a break in it. A pipe with spaces around it stays a separator.
String _fixPipes(String line) => line.replaceAllMapped(RegExp(r'(?<=[A-Za-z0-9])\|(?=[A-Za-z0-9])'), (_) => 'I');

/// Trims punctuation OCR often leaves around a token and drops characters a serial number cannot have.
String _clean(String token) {
  final trimmed = token.replaceAll(RegExp(r'^[^A-Za-z0-9]+|[^A-Za-z0-9]+$'), '');
  return trimmed.replaceAll(RegExp(r'[^A-Za-z0-9\-_/.]'), '');
}

bool _hasDigit(String s) => RegExp(r'\d').hasMatch(s);
bool _hasLetter(String s) => RegExp(r'[A-Za-z]').hasMatch(s);

/// Whether [token] could be a serial number when nothing on the label points at it.
bool _plausible(String token) {
  if (token.length < 5 || token.length > 32) return false;
  if (!_hasDigit(token)) return false; // words and brand names have no digits
  if (_date.hasMatch(token) || _rating.hasMatch(token) || _phone.hasMatch(token)) return false;
  // "12.5" or "1/2" style numbers: too few real characters
  if (token.replaceAll(RegExp(r'[^A-Za-z0-9]'), '').length < 5) return false;
  return true;
}

int _score(String token, {required int base, required bool onOtherLine}) {
  var s = base;
  final n = token.length;
  // Real serial numbers run to about 24 characters (ZL08FGS2Y2511BAI26961 is 21).
  if (n >= 8 && n <= 24) {
    s += 10;
  } else if (n >= 6 && n <= 32) {
    s += 5;
  }
  s += _hasDigit(token) && _hasLetter(token) ? 8 : (_hasDigit(token) ? 3 : 0);
  if (token == token.toUpperCase()) s += 2;
  // A serial number is one run of letters and digits; hyphens usually mean a model code (ZL-NU208UGFS-AI).
  if (token.contains('-')) s -= 5;
  if (onOtherLine) s -= 25;
  return s;
}

/// Serial-number candidates found in [lines], best first, upper-cased, without repeats (at most [max]).
List<String> serialCandidates(Iterable<String> lines, {int max = 8}) {
  final found = <String, int>{}; // candidate -> best score
  final order = <String>[]; // first-seen order, to keep ties stable

  void offer(String raw, int score) {
    final token = _clean(raw).toUpperCase();
    if (token.isEmpty) return;
    final known = found[token];
    if (known == null) {
      found[token] = score;
      order.add(token);
    } else if (score > known) {
      found[token] = score;
    }
  }

  final list = lines.map((l) => _fixPipes(l).trim()).where((l) => l.isNotEmpty).toList();
  var valueOnNextLine = false;

  for (final line in list) {
    final other = _notSerialLine.hasMatch(line);

    if (valueOnNextLine) {
      valueOnNextLine = false;
      for (final t in line.split(_separators)) {
        final c = _clean(t);
        if (c.length >= 4) offer(c, _score(c, base: 90, onOtherLine: false));
      }
      continue;
    }

    final labelled = _label.firstMatch(line);
    if (labelled != null) {
      final rest = (labelled.group(1) ?? '').trim();
      if (rest.isEmpty) {
        valueOnNextLine = true;
      } else {
        final parts = rest.split(RegExp(r'\s+')).map(_clean).where((t) => t.isNotEmpty).toList();
        if (parts.isNotEmpty && parts.first.length >= 4) offer(parts.first, _score(parts.first, base: 100, onOtherLine: false));
        // Some labels space the serial out ("ZL04 UN2Y 2607"): also offer the pieces run together.
        if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => p.length >= 3 && RegExp(r'^[A-Za-z0-9]+$').hasMatch(p))) {
          final joined = parts.join();
          offer(joined, _score(joined, base: 95, onOtherLine: false));
        }
      }
      continue;
    }

    for (final t in line.split(_separators)) {
      if (t.startsWith('+')) continue; // "+91-9598640 640": a phone number, however OCR split it
      final c = _clean(t);
      if (_plausible(c)) offer(c, _score(c, base: 0, onOtherLine: other));
    }
  }

  // List.sort is not stable, so ties are broken by the order they were first seen.
  final index = {for (var i = 0; i < order.length; i++) order[i]: i};
  final ranked = order.toList()
    ..sort((a, b) {
      final byScore = found[b]!.compareTo(found[a]!);
      return byScore != 0 ? byScore : index[a]!.compareTo(index[b]!);
    });
  final top = ranked.take(max).toList();

  // OCR confuses letters with digits; put the digit-corrected reading right after each of the best two.
  final withFixes = <String>[];
  for (var i = 0; i < top.length; i++) {
    withFixes.add(top[i]);
    if (i < 2) {
      final fixed = digitCorrected(top[i]);
      if (fixed != top[i] && !top.contains(fixed) && !withFixes.contains(fixed)) withFixes.add(fixed);
    }
  }
  return withFixes.take(max).toList();
}

/// [serial] with the letters that are almost certainly digits turned into digits, the mistakes OCR
/// makes most: an `O` next to a digit is a zero (`ZLO8F` -> `ZL08F`), and an `I`, `L`, `S`, `B` or `Z`
/// with a digit on both sides is a 1, 1, 5, 8 or 2. Anything else is left alone. The result is only
/// ever offered as an extra choice, never in place of what was read.
String digitCorrected(String serial) {
  bool digit(int i) => i >= 0 && i < serial.length && RegExp(r'\d').hasMatch(serial[i]);
  const between = {'I': '1', 'L': '1', 'S': '5', 'B': '8', 'Z': '2'};
  final out = StringBuffer();
  for (var i = 0; i < serial.length; i++) {
    final ch = serial[i];
    if (ch == 'O' && (digit(i - 1) || digit(i + 1))) {
      out.write('0');
    } else if (between.containsKey(ch) && digit(i - 1) && digit(i + 1)) {
      out.write(between[ch]);
    } else {
      out.write(ch);
    }
  }
  return out.toString();
}

/// How much [value] (a scanned barcode) looks like a serial number rather than a model code, a phone
/// number or a product code. Only used to put the likeliest barcode first when several are in view.
int serialLikelihood(String value) {
  final t = _clean(value).toUpperCase();
  if (t.isEmpty) return -1000;
  var s = _score(t, base: 0, onOtherLine: false);
  if (!_plausible(t)) s -= 40;
  // A bare 12/13-digit code is a product barcode (EAN/UPC), not a unit's serial number.
  if (RegExp(r'^\d{12,13}$').hasMatch(t)) s -= 12;
  return s;
}

/// The words of one recognised line, for tapping: split where a label ends (`S/N:ZL04...`), with the
/// punctuation OCR leaves at the edges trimmed and pipes read as the capital I they are.
List<String> selectableTokens(String line) => [
      for (final t in _fixPipes(line).trim().split(_separators))
        if (_clean(t).isNotEmpty) _clean(t),
    ];

/// The text made by choosing [tokens] in the order given: run together and upper-cased, since a serial
/// number that OCR split at a space is still one serial number.
String joinedSelection(Iterable<String> tokens) => tokens.join().toUpperCase();
