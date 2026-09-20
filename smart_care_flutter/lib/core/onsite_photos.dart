/// Photos an engineer takes on arrival, before starting work on an on-site job.
enum VisitPhotoKind { serial, product, issue, other }

const kVisitPhotoLabels = {
  VisitPhotoKind.serial: 'Serial number',
  VisitPhotoKind.product: 'Product',
  VisitPhotoKind.issue: 'Issue / fault',
  VisitPhotoKind.other: 'Other',
};

const kVisitPhotoHints = {
  VisitPhotoKind.serial: 'A clear, readable shot of the serial number label.',
  VisitPhotoKind.product: 'The whole unit, so it can be identified.',
  VisitPhotoKind.issue: 'The fault or damage the customer described.',
  VisitPhotoKind.other: 'Anything else worth recording.',
};

/// These three are needed before work can start; "other" is optional.
const kRequiredVisitPhotoKinds = [VisitPhotoKind.serial, VisitPhotoKind.product, VisitPhotoKind.issue];

/// The required kinds that [picked] doesn't cover yet, in the order they're asked for.
List<VisitPhotoKind> missingVisitPhotoKinds(Iterable<VisitPhotoKind> picked) {
  final have = picked.toSet();
  return [for (final k in kRequiredVisitPhotoKinds) if (!have.contains(k)) k];
}

/// The image type to upload a picked file as, from its name. Phones re-encode
/// picked photos to JPEG, so anything unrecognised is treated as JPEG.
String imageContentType(String fileName) {
  final name = fileName.toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}
