import 'onsite_ticket.dart' show localPhoneDigits;

/// What was typed into a contact search box, read as a new contact: "Priya Nair 9876543210" is a name
/// and a phone number, "9876543210" is only a phone number, "Priya" is only a name.
({String name, String phone}) newContactFromText(String text) {
  final t = text.trim();
  if (t.isEmpty) return (name: '', phone: '');
  final tokens = t.split(RegExp(r'\s+'));
  bool phoneToken(String s) => RegExp(r'^[+\d][\d\-]*$').hasMatch(s);
  int digits(String s) => s.replaceAll(RegExp(r'\D'), '').length;

  // The number is the tail of what was typed: take words from the end while they are digits, until it
  // is a whole number (10 digits), then a country prefix (+91, 91, 0) if one comes right before it.
  var start = tokens.length;
  var count = 0;
  while (start > 0 && phoneToken(tokens[start - 1]) && count < 10) {
    start--;
    count += digits(tokens[start]);
  }
  if (count >= 10 && start > 0 && RegExp(r'^(\+91|91|0)$').hasMatch(tokens[start - 1])) start--;

  // Too few digits to be a phone number ("Shop 2", "Room 12") is just part of the name.
  if (count < 6) return (name: t, phone: '');
  return (name: tokens.sublist(0, start).join(' '), phone: tokens.sublist(start).join(' '));
}

/// Whether a saved contact matches what was typed: part of the name, or part of the phone number in
/// any spelling ("98765" finds "+91 98765-43210").
bool contactMatches(Map<String, dynamic> contact, String query) {
  final q = query.trim().toLowerCase();
  if (q.isEmpty) return false;
  if ('${contact['name'] ?? ''}'.toLowerCase().contains(q)) return true;
  var digits = q.replaceAll(RegExp(r'\D'), '');
  if (q.startsWith('+91') && digits.length > 2) digits = digits.substring(2); // the country code is not part of the number
  return digits.isNotEmpty && localPhoneDigits('${contact['phone'] ?? ''}').contains(digits);
}
