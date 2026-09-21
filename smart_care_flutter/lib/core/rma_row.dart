/// The two lines of an RMA in a list: the customer on top, and the RMA code with the rest of the
/// detail (the product, a search hint) beneath it. A request with no customer name falls back to the
/// RMA code on top so a row is never headed by nothing.
({String title, String sub, bool titleIsCode}) rmaRowLines({required Object? code, required Object? customer, Object? detail}) {
  final rma = '${code ?? ''}'.trim();
  final name = '${customer ?? ''}'.trim();
  final more = '${detail ?? ''}'.trim();
  if (name.isEmpty) return (title: rma, sub: more, titleIsCode: true);
  return (title: name, sub: [rma, more].where((s) => s.isNotEmpty).join(' · '), titleIsCode: false);
}
