import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart' show ApiException;
import '../../core/contact_text.dart';
import '../../core/helpers.dart';
import '../../core/status_rules.dart' show damageLabel, isFlagSet;
import '../../sheets/status_form_fields.dart' show FormHint, FormTick;
import '../../core/onsite_ticket.dart' show isValidPhone10, localPhoneDigits;
import '../../core/serial_anchor.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import '../shared/serial_anchor_note.dart';
import 'firm_data.dart';

String _damageText(_DraftItem it) {
  final damage = damageLabel({'waterDamage': it.waterDamage, 'physicalDamage': it.physicalDamage});
  return damage.isEmpty ? '' : ' · $damage';
}

class _DraftItem {
  _DraftItem();
  final snCtl = TextEditingController();
  final probCtl = TextEditingController();
  final dateCtl = TextEditingController();
  final chargeCtl = TextEditingController();
  bool inWarranty = true;

  /// Seen at intake. The RMA slip then says that charges may apply.
  bool waterDamage = false;
  bool physicalDamage = false;

  /// An item that came from the saved request being edited, and its status there (closed items are never touched).
  bool existing = false;
  String status = '';

  /// The serial as the saved request loaded it. Sent as `previousSerialNumber` so the server keeps this
  /// item's status, charge and warranty flag when the serial is corrected. Null for items added in the form.
  String? loadedSerial;
  bool get isClosed => const {'closed', 'cancelled', 'canceled'}.contains(status.toLowerCase());

  // Replacement/installation lineage for the current serial number — mirrors
  // ServicedProductCard.tsx's onBlur lookups. Re-checked whenever the serial
  // changes; `_lineageCheckedSerial` avoids re-querying the same value.
  Map<String, dynamic>? replacementLineage;
  Map<String, dynamic>? installationLineage;
  bool lineageLoading = false;
  String? lineageCheckedSerial;
  Timer? lineageDebounce;

  // The serial's purchase-date anchor (GET /api/serial-anchors), when the firm has it switched on.
  SerialAnchor? anchor;
  String? anchorCheckedSerial;

  /// Set by the item row on every build: the brand and product warranty this item is filed under.
  String? companyId;
  num? warrantyMonths;
  num baseServiceCharge = 0;

  factory _DraftItem.from(Map it) {
    final d = _DraftItem();
    d.snCtl.text = '${it['serialNumber'] ?? ''}';
    d.probCtl.text = '${it['problemDescription'] ?? ''}';
    d.dateCtl.text = dateInput(it['purchaseDate']);
    d.chargeCtl.text = '${it['serviceCharge'] ?? 0}';
    d.inWarranty = it['inWarranty'] != false;
    d.waterDamage = isFlagSet(it['waterDamage']);
    d.physicalDamage = isFlagSet(it['physicalDamage']);
    d.existing = true;
    d.status = '${it['status'] ?? ''}';
    final loaded = d.snCtl.text.trim();
    d.loadedSerial = loaded.isEmpty ? null : loaded;
    return d;
  }
}

class _DraftProduct {
  _DraftProduct();
  String? productId;
  final nameCtl = TextEditingController();
  final modelCtl = TextEditingController();
  String? companyId;
  final companyCtl = TextEditingController();
  final items = <_DraftItem>[_DraftItem()];
  bool expanded = false;

  factory _DraftProduct.from(Map p) {
    final d = _DraftProduct();
    d.productId = p['productId']?.toString();
    d.nameCtl.text = '${p['productName'] ?? ''}';
    d.modelCtl.text = '${p['modelNo'] ?? ''}';
    d.companyId = p['companyId']?.toString();
    d.companyCtl.text = '${p['companyName'] ?? ''}';
    final items = (p['items'] as List? ?? []).cast<Map>();
    d.items.clear();
    d.items.addAll(items.isEmpty ? [_DraftItem()] : items.map((it) => _DraftItem.from(it)));
    return d;
  }
}

/// Create/edit a service request (RMA) — mirrors `ProductRequestDialog`'s
/// service-request mode (contact picker, bill fields, repeatable
/// products → repeatable serial-numbered items). See
/// API_REFERENCE.md `employee` for the exact submitted shape.
class RequestWizardScreen extends StatefulWidget {
  const RequestWizardScreen({super.key, this.initial});
  final Map<String, dynamic>? initial;
  bool get isEdit => initial != null;

  @override
  State<RequestWizardScreen> createState() => _RequestWizardScreenState();
}

class _RequestWizardScreenState extends State<RequestWizardScreen> {
  String? _contactId;
  bool _contactSearchOpen = false;
  final _contactQuery = TextEditingController();
  // "New contact" form: opens when the search finds nobody, filled from what was typed.
  final _nctName = TextEditingController();
  final _nctPhone = TextEditingController();
  final _nctEmail = TextEditingController();
  final _nctAddress = TextEditingController();
  String _nctType = 'customer';
  bool _nctTouched = false;
  bool _nctSaving = false;
  final _billRef = TextEditingController();
  final _billImageUrl = TextEditingController();
  final _overallCharge = TextEditingController(text: '0');
  final _products = <_DraftProduct>[];
  bool _submitting = false;
  bool _uploadingBill = false;
  final _preRmaCodeField = TextEditingController();
  String? _preRmaCode;
  bool _importing = false;

  // "Add a product" form — mirrors the website's `ProductForm`: search an
  // existing product by model no., or create one (and, if needed, its
  // company) inline, then append it to `_products` as a collapsed card.
  String? _pickProductId;
  bool _creatingNewProduct = false;
  final _productQuery = TextEditingController();
  final _npName = TextEditingController();
  final _npModel = TextEditingController();
  final _npCategory = TextEditingController();
  final _npWarranty = TextEditingController(text: '12');
  final _npServiceCharge = TextEditingController(text: '0');
  String? _pickCompanyId;
  bool _creatingNewCompany = false;
  final _companyQuery = TextEditingController();
  final _ncName = TextEditingController();
  final _ncEmail = TextEditingController();
  final _ncPhone = TextEditingController();
  final _ncAddress = TextEditingController();
  final _ncWebsite = TextEditingController();
  List<_DraftItem> _pickItems = [_DraftItem()];
  bool _addBusy = false;

  @override
  void initState() {
    super.initState();
    final init = widget.initial;
    if (init != null) {
      _contactId = init['contactId']?.toString() ?? (init['requesterInfo'] as Map?)?['_id']?.toString();
      _billRef.text = '${init['billReferenceNo'] ?? ''}';
      _billImageUrl.text = '${init['billImage'] ?? ''}';
      _overallCharge.text = '${init['overallServiceCharge'] ?? 0}';
      final products = (init['servicedProducts'] as List? ?? []).cast<Map>();
      _products.addAll(products.map((p) => _DraftProduct.from(p)));
      // Editing: ask about each serial once the screen is up, so a locked date shows read-only at once.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        for (final p in _products) {
          for (final it in p.items) {
            it.companyId = p.companyId;
            _checkAnchor(it);
          }
        }
      });
    }
  }

  void _resetAddForm() {
    _pickProductId = null;
    _creatingNewProduct = false;
    _productQuery.clear();
    _npName.clear();
    _npModel.clear();
    _npCategory.clear();
    _npWarranty.text = '12';
    _npServiceCharge.text = '0';
    _pickCompanyId = null;
    _creatingNewCompany = false;
    _companyQuery.clear();
    _ncName.clear();
    _ncEmail.clear();
    _ncPhone.clear();
    _ncAddress.clear();
    _ncWebsite.clear();
    _pickItems = [_DraftItem()];
  }

  @override
  void dispose() {
    for (final c in [_nctName, _nctPhone, _nctEmail, _nctAddress]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Debounced so the lineage endpoints aren't hit on every keystroke — fires
  /// ~600ms after the last edit, closest mobile equivalent of the website's
  /// onBlur trigger (ScField has no focus-loss hook to attach to).
  void _scheduleLineageCheck(_DraftItem it) {
    it.lineageDebounce?.cancel();
    // A different serial makes the old answer stale at once: a date that was locked to the old serial goes too.
    final old = it.anchor;
    if (old != null && it.snCtl.text.trim() != it.anchorCheckedSerial) {
      setState(() {
        if (old.readOnly) it.dateCtl.clear();
        it.anchor = null;
      });
    }
    it.lineageDebounce = Timer(const Duration(milliseconds: 600), () => _checkLineage(it));
  }

  Future<Map<String, dynamic>?> _fetchLineage(FirmData d, String path, Map<String, String> query) async {
    try {
      final res = await d.session.api.request('GET', path, query: query);
      return Map<String, dynamic>.from(res.data as Map);
    } catch (_) {
      return null;
    }
  }

  /// Checks whether this serial was previously issued as a same-day
  /// replacement (replacement-lineage) or installed by this firm
  /// (installation-lineage) — mirrors ServicedProductCard.tsx's
  /// checkReplacementLineage/checkInstallationLineage exactly.
  Future<void> _checkLineage(_DraftItem it) async {
    final serial = it.snCtl.text.trim();
    if (serial.isEmpty) {
      setState(() {
        it.replacementLineage = null;
        it.installationLineage = null;
        it.lineageCheckedSerial = null;
        it.anchor = null;
        it.anchorCheckedSerial = null;
      });
      return;
    }
    if (serial == it.lineageCheckedSerial) {
      if (it.anchor == null || it.anchorCheckedSerial != serial) await _checkAnchor(it);
      return;
    }
    if (!mounted) return;
    setState(() => it.lineageLoading = true);
    final d = context.read<FirmData>();
    final replacementQuery = {'serialNumber': serial, if (_contactId != null) 'contactId': _contactId}.cast<String, String>();
    final replacement = await _fetchLineage(d, '/api/firm-admin/service-requests/replacement-lineage', replacementQuery);
    // Installation history only exists when the firm has Installation; asking without it just returns nothing.
    final installation = d.session.moduleOn('installation') ? await _fetchLineage(d, '/api/firm-admin/service-requests/installation-lineage', {'serialNumber': serial}) : null;
    if (!mounted) return;
    setState(() {
      it.replacementLineage = replacement;
      it.installationLineage = installation;
      it.lineageCheckedSerial = serial;
      it.lineageLoading = false;
    });
    await _checkAnchor(it);
  }

  /// Fetches the purchase-date anchor for the item's serial. A locked date replaces what was typed (and the
  /// warranty suggestion follows it); on the serial's own first job, or when nothing is known yet, the field stays typeable.
  Future<void> _checkAnchor(_DraftItem it) async {
    final serial = it.snCtl.text.trim();
    if (serial.isEmpty || !mounted) return;
    final d = context.read<FirmData>();
    final jobId = widget.isEdit ? recordId(widget.initial!) : null;
    final fetched = await fetchSerialAnchor(d.session.api, serial: serial, companyId: it.companyId, jobKind: 'rma', jobId: jobId, enabled: d.session.moduleOn('serial-anchors'));
    if (!mounted || it.snCtl.text.trim() != serial) return;
    setState(() {
      it.anchor = fetched;
      it.anchorCheckedSerial = serial;
      final a = fetched;
      // Only the date is filled in, and only on an open item. A saved item keeps its own warranty flag and
      // charge (staff may have set them on purpose), and a closed item is left exactly as it was: the server
      // guards closed jobs, and silently re-dating one would also re-price it.
      if (a != null && a.readOnly && !it.isClosed) {
        final iso = _isoDay(a.purchaseDate!);
        if (it.dateCtl.text.trim() != iso) {
          it.dateCtl.text = iso;
          if (!it.existing) {
            it.inWarranty = computeInWarranty(iso, it.warrantyMonths);
            it.chargeCtl.text = it.inWarranty ? '0' : '${it.baseServiceCharge}';
          }
        }
      }
    });
  }

  static String _isoDay(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  void _showReplacementHistory(_DraftItem it) {
    final hops = (it.replacementLineage?['history'] as List? ?? []).cast<Map>();
    showScSheet(
      context,
      title: 'Replacement history',
      subtitle: it.snCtl.text.trim(),
      child: hops.isEmpty
          ? Text('No history found for this serial number.', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6)))
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (it.anchor != null && it.anchor!.enforced && it.anchor!.originCaption.isNotEmpty) ...[
                  Text('Purchase date: ${it.anchor!.originCaption}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.75))),
                  if (it.anchor!.chainText.isNotEmpty) Text('Units: ${it.anchor!.chainText}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.75))),
                  const SizedBox(height: 10),
                ],
                for (final hop in hops) ...[
                  Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(11),
                    decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(children: [
                          Expanded(
                            child: Text(
                              '${hop['fromSerial'] ?? 'unknown'} → ${hop['toSerial'] ?? ''}',
                              style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace']),
                            ),
                          ),
                          Text(formatDate(hop['eventDate']), style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.5))),
                        ]),
                        const SizedBox(height: 4),
                        Text('Customer: ${hop['contactName'] ?? '—'}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                        Text('RMA: ${hop['rmaCode'] ?? '—'}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                        if ('${hop['fromPurchaseDate'] ?? ''}'.isNotEmpty)
                          Text('Recorded purchase date: ${formatDate(hop['fromPurchaseDate'])}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                      ],
                    ),
                  ),
                ],
              ],
            ),
    );
  }

  Future<void> _addProductToRequest(FirmData d) async {
    if (_pickItems.any((it) => it.snCtl.text.trim().isEmpty || it.probCtl.text.trim().isEmpty || it.dateCtl.text.trim().isEmpty)) {
      d.session.showToast('Fill in serial number, fault description, and purchase date for every unit.', error: true);
      return;
    }
    setState(() => _addBusy = true);
    try {
      String productId;
      String productName;
      String modelNo;
      String companyId;
      String companyName;
      num serviceCharge;

      if (_pickProductId != null) {
        final picked = d.products.firstWhere((p) => recordId(p) == _pickProductId);
        productId = recordId(picked);
        productName = '${picked['name'] ?? ''}';
        modelNo = '${picked['modelNo'] ?? ''}';
        companyId = '${picked['companyId'] ?? ''}';
        companyName = '${picked['companyName'] ?? ''}';
        serviceCharge = (picked['serviceCharge'] as num?) ?? 0;
      } else {
        if (_npName.text.trim().isEmpty || _npModel.text.trim().isEmpty || _npCategory.text.trim().isEmpty) {
          d.session.showToast('Product name, model no. and category are required.', error: true);
          setState(() => _addBusy = false);
          return;
        }
        if (_creatingNewCompany) {
          if (_ncName.text.trim().isEmpty || _ncEmail.text.trim().isEmpty || _ncPhone.text.trim().isEmpty || _ncAddress.text.trim().isEmpty) {
            d.session.showToast('Company name, email, phone, and address are required for a new company.', error: true);
            setState(() => _addBusy = false);
            return;
          }
          final res = await d.session.api.request('POST', '/api/firm-admin/products-with-company', body: {
            'productData': {
              'name': _npName.text.trim(),
              'modelNo': _npModel.text.trim(),
              'category': _npCategory.text.trim(),
              'warranty': num.tryParse(_npWarranty.text.trim()) ?? 12,
              'serviceCharge': num.tryParse(_npServiceCharge.text.trim()) ?? 0,
            },
            'companyData': {
              'name': _ncName.text.trim(),
              'email': _ncEmail.text.trim(),
              'contact': _ncPhone.text.trim(),
              'address': _ncAddress.text.trim(),
              'website': _ncWebsite.text.trim(),
            },
          });
          final created = Map<String, dynamic>.from(res.data as Map);
          productId = recordId(created);
          productName = '${created['name'] ?? _npName.text.trim()}';
          modelNo = '${created['modelNo'] ?? _npModel.text.trim()}';
          companyId = '${created['companyId'] ?? ''}';
          companyName = _ncName.text.trim();
          serviceCharge = (created['serviceCharge'] as num?) ?? num.tryParse(_npServiceCharge.text.trim()) ?? 0;
          d.companies.insert(0, {'id': companyId, 'name': companyName});
        } else if (_pickCompanyId != null) {
          final company = d.companies.firstWhere((c) => recordId(c) == _pickCompanyId);
          final res = await d.session.api.request('POST', '/api/firm-admin/products', body: {
            'name': _npName.text.trim(),
            'modelNo': _npModel.text.trim(),
            'category': _npCategory.text.trim(),
            'warranty': num.tryParse(_npWarranty.text.trim()) ?? 12,
            'serviceCharge': num.tryParse(_npServiceCharge.text.trim()) ?? 0,
            'companyId': _pickCompanyId,
          });
          final created = Map<String, dynamic>.from(res.data as Map);
          productId = recordId(created);
          productName = '${created['name'] ?? _npName.text.trim()}';
          modelNo = '${created['modelNo'] ?? _npModel.text.trim()}';
          companyId = _pickCompanyId!;
          companyName = '${company['name'] ?? ''}';
          serviceCharge = (created['serviceCharge'] as num?) ?? num.tryParse(_npServiceCharge.text.trim()) ?? 0;
        } else {
          d.session.showToast('Select or create a company for this product.', error: true);
          setState(() => _addBusy = false);
          return;
        }
        d.products.insert(0, {'id': productId, 'name': productName, 'modelNo': modelNo, 'companyId': companyId, 'companyName': companyName, 'serviceCharge': serviceCharge});
      }

      final newProduct = _DraftProduct();
      newProduct.productId = productId;
      newProduct.nameCtl.text = productName;
      newProduct.modelCtl.text = modelNo;
      newProduct.companyId = companyId;
      newProduct.companyCtl.text = companyName;
      newProduct.items.clear();
      for (final it in _pickItems) {
        final item = _DraftItem();
        item.snCtl.text = it.snCtl.text.trim();
        item.probCtl.text = it.probCtl.text.trim();
        item.dateCtl.text = it.dateCtl.text.trim();
        item.inWarranty = it.inWarranty;
        item.waterDamage = it.waterDamage;
        item.physicalDamage = it.physicalDamage;
        item.chargeCtl.text = it.inWarranty ? '0' : '$serviceCharge';
        item.anchor = it.anchor;
        item.anchorCheckedSerial = it.anchorCheckedSerial;
        item.companyId = companyId;
        newProduct.items.add(item);
      }
      setState(() {
        _products.add(newProduct);
        _resetAddForm();
      });
      d.session.showToast('$productName added.');
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _addBusy = false);
    }
  }

  /// The loaded contact with this number: written the same way first, then the same number in another style.
  Map<String, dynamic>? _contactWithPhone(FirmData d, String phone) =>
      d.contacts.where((c) => c['phone'] == phone).firstOrNull ??
      (isValidPhone10(phone) ? d.contacts.where((c) => localPhoneDigits('${c['phone'] ?? ''}') == localPhoneDigits(phone)).firstOrNull : null);

  /// The contact that already has the number, when the server refused a new one for that reason: someone else saved it after
  /// this list was loaded. Null for any other error.
  Map<String, dynamic>? _alreadySaved(FirmData d, Object error) {
    if (error is! ApiException || error.code != 'CONTACT_PHONE_EXISTS') return null;
    final existing = error.details?['existing'];
    if (existing is! Map) return null;
    final contact = Map<String, dynamic>.from(existing);
    if (!d.contacts.any((c) => recordId(c) == recordId(contact))) d.contacts.insert(0, contact);
    return contact;
  }

  /// Pulls a customer-raised pre-RMA (see the customer app's "New pre-RMA")
  /// into this wizard: products/items and, where possible, the matching
  /// contact — so front-desk staff don't re-type what the customer already
  /// gave. The pre-RMA's `customerUserId` points at a `users` doc, not a
  /// `contacts` doc, so there's no guaranteed existing contact to match;
  /// we look one up by phone and create one if none exists.
  Future<void> _importPreRma() async {
    final code = _preRmaCodeField.text.trim();
    if (code.isEmpty) return;
    final d = context.read<FirmData>();
    setState(() => _importing = true);
    try {
      final res = await d.session.api.request('GET', '/api/firm-admin/pre-service-requests/${Uri.encodeComponent(code)}');
      final doc = Map<String, dynamic>.from(res.data as Map);
      final customer = doc['customerDetails'] as Map?;
      final phone = customer?['phone']?.toString();

      String? contactId;
      if (phone != null) {
        final existing = _contactWithPhone(d, phone);
        if (existing != null) contactId = recordId(existing);
      }
      if (contactId == null && customer != null) {
        try {
          final created = await d.session.api.request('POST', '/api/firm-admin/contacts', body: {
            'name': customer['name'],
            'phone': customer['phone'],
            'email': customer['email'],
            'type': 'customer',
          });
          final createdContact = created.data as Map;
          contactId = recordId(Map<String, dynamic>.from(createdContact));
          d.contacts.insert(0, Map<String, dynamic>.from(createdContact));
        } on ApiException catch (e) {
          final saved = _alreadySaved(d, e);
          if (saved == null) rethrow;
          contactId = recordId(saved);
        }
      }

      final products = (doc['servicedProducts'] as List? ?? []).cast<Map>();
      setState(() {
        _preRmaCode = code;
        if (contactId != null) _contactId = contactId;
        if (products.isNotEmpty) {
          _products.clear();
          _products.addAll(products.map((p) => _DraftProduct.from(p)));
        }
      });
      d.session.showToast('Imported $code.');
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

  Future<void> _pickBillImage() async {
    final d = context.read<FirmData>();
    final api = d.session.api;
    final picker = ImagePicker();
    final file = await picker.pickImage(source: ImageSource.gallery, imageQuality: 88, maxWidth: 2000, maxHeight: 2000, requestFullMetadata: false);
    if (file == null) return;
    setState(() => _uploadingBill = true);
    try {
      final bytes = await File(file.path).readAsBytes();
      final res = await api.uploadBytes(path: '/api/upload', fieldName: 'file', fileName: file.name, bytes: bytes, fields: const {'type': 'bills'});
      final url = (res.data as Map)['fileUrl']?.toString() ?? '';
      setState(() => _billImageUrl.text = url);
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _uploadingBill = false);
    }
  }

  Future<void> _submit() async {
    final d = context.read<FirmData>();
    if (_contactId == null || _contactId!.isEmpty) {
      d.session.showToast('Pick a contact.', error: true);
      return;
    }
    final servicedProducts = <Map<String, dynamic>>[];
    for (final p in _products) {
      final items = <Map<String, dynamic>>[];
      for (final it in p.items) {
        final serial = it.snCtl.text.trim();
        final problem = it.probCtl.text.trim();
        final purchaseDate = it.dateCtl.text.trim();
        // A unit slot nobody touched (e.g. "Add unit" tapped then left alone) is
        // dropped silently. One that's partially filled must be completed —
        // matches the website, where serial/problem/date are required on every item.
        if (serial.isEmpty && problem.isEmpty && purchaseDate.isEmpty) continue;
        if (serial.isEmpty || problem.isEmpty || purchaseDate.isEmpty) {
          d.session.showToast('Fill in serial number, fault description, and purchase date for every unit.', error: true);
          return;
        }
        items.add({
          'serialNumber': serial,
          if (widget.isEdit && it.existing && it.loadedSerial != null) 'previousSerialNumber': it.loadedSerial,
          'problemDescription': problem,
          'purchaseDate': purchaseDate,
          'inWarranty': it.inWarranty,
          'waterDamage': it.waterDamage,
          'physicalDamage': it.physicalDamage,
          'serviceCharge': num.tryParse(it.chargeCtl.text.trim()) ?? 0,
        });
      }
      if (p.nameCtl.text.trim().isEmpty && items.isEmpty) continue;
      servicedProducts.add({
        if (p.productId != null) 'productId': p.productId,
        'productName': p.nameCtl.text.trim(),
        'modelNo': p.modelCtl.text.trim(),
        if (p.companyId != null) 'companyId': p.companyId,
        'companyName': p.companyCtl.text.trim(),
        'quantity': items.length,
        'items': items,
      });
    }
    if (servicedProducts.isEmpty) {
      d.session.showToast('Add at least one product.', error: true);
      return;
    }
    setState(() => _submitting = true);
    final body = {
      'contactId': _contactId,
      'servicedProducts': servicedProducts,
      'billReferenceNo': _billRef.text.trim(),
      'billImageUrl': _billImageUrl.text.trim().isEmpty ? null : _billImageUrl.text.trim(),
      'overallServiceCharge': num.tryParse(_overallCharge.text.trim()) ?? 0,
      if (_preRmaCode != null) 'preRmaCode': _preRmaCode,
    };
    final ok = widget.isEdit
        ? await d.send('PUT', '/api/employee/service-requests/${recordId(widget.initial!)}', body: body, success: 'Request updated.', refresh: false)
        : await d.send('POST', '/api/employee/service-requests', body: body, success: 'Request created.');
    if (!ok && !widget.isEdit && d.lastSendTimedOut) {
      // The request may have been created. Refresh the list and leave this screen so the same
      // form cannot be submitted a second time before the user has checked.
      await d.fetchAll();
      if (!mounted) return;
      setState(() => _submitting = false);
      Navigator.of(context).pop(true);
      return;
    }
    if (!mounted) return;
    setState(() => _submitting = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    return Scaffold(
      appBar: AppHeader(title: widget.isEdit ? 'Edit request' : 'New service request'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          // Pre-RMA codes come from the customer portal: no portal, no lookup field.
          if (!widget.isEdit && d.session.moduleOn('customer-portal')) ...[
            const SectionLabel('Import from a pre-RMA code'),
            Row(children: [
              Expanded(child: ScField(label: 'Pre-RMA code', controller: _preRmaCodeField, hint: 'PRE-8841')),
              const SizedBox(width: 9),
              ScButton(label: _importing ? '…' : 'Import', dense: true, onTap: _importing ? null : _importPreRma),
            ]),
            const SizedBox(height: 18),
          ],
          const SectionLabel('Contact'),
          _contactPicker(d),
          const SizedBox(height: 18),
          const SectionLabel('Products'),
          ...List.generate(_products.length, (i) => _addedProductCard(d, i)),
          _addProductForm(d),
          const SizedBox(height: 8),
          const SectionLabel('Bill & charges'),
          ScField(label: 'Bill reference no.', controller: _billRef),
          const SizedBox(height: 12),
          ScButton(
            label: _uploadingBill ? 'Uploading…' : (_billImageUrl.text.isEmpty ? 'Attach bill photo' : 'Bill photo attached'),
            icon: _billImageUrl.text.isEmpty ? PhosphorIconsRegular.camera : PhosphorIconsRegular.checkCircle,
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: _uploadingBill ? null : _pickBillImage,
          ),
          const SizedBox(height: 12),
          ScField(label: 'Overall service charge (₹)', controller: _overallCharge),
          const SizedBox(height: 22),
          ScButton(label: _submitting ? 'Saving…' : (widget.isEdit ? 'Save changes' : 'Create the request'), expand: true, onTap: _submitting ? null : _submit),
        ],
      ),
    );
  }

  /// Searchable contact combobox: type a name/phone, tap a match, the list
  /// collapses into a compact "selected" row. Replaces the old fully
  /// expanded radio list, which was unusable once a firm had more than a
  /// handful of contacts.
  Widget _contactPicker(FirmData d) {
    final selected = _contactId == null ? null : d.contacts.firstWhere((c) => recordId(c) == _contactId, orElse: () => const {});
    if (selected != null && selected.isNotEmpty && !_contactSearchOpen) {
      return ScListRow(
        title: '${selected['name'] ?? ''}',
        sub: '${selected['phone'] ?? ''}',
        tag: const Text('Change', style: TextStyle(fontSize: 11.5, color: AppColors.accent)),
        icon: PhosphorIconsRegular.addressBook,
        meta: '',
        onTap: () => setState(() => _contactSearchOpen = true),
      );
    }

    final query = _contactQuery.text.trim().toLowerCase();
    final matches = query.isEmpty ? const <Map<String, dynamic>>[] : d.contacts.where((c) => contactMatches(c, query)).take(20).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScSearchBar(
          controller: _contactQuery,
          hint: 'Search contact name or phone',
          onChanged: (_) => setState(() {
            // Until the form is edited by hand it follows what is being typed.
            if (!_nctTouched) {
              final read = newContactFromText(_contactQuery.text);
              _nctName.text = read.name;
              _nctPhone.text = read.phone;
            }
          }),
        ),
        if (query.isNotEmpty) ...[
          const SizedBox(height: 8),
          if (matches.isEmpty)
            _newContactForm(d)
          else
            ...matches.map((c) => Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: ScListRow(
                    title: '${c['name'] ?? ''}',
                    sub: '${c['phone'] ?? ''}',
                    tag: Icon(PhosphorIconsRegular.checkCircle, size: 17, color: AppColors.textMuted(0.37)),
                    icon: PhosphorIconsRegular.addressBook,
                    meta: '',
                    onTap: () => setState(() => _chooseContact(c)),
                  ),
                )),
        ],
      ],
    );
  }

  /// Nobody matched what was typed: the form for a new contact opens right there, filled in from the
  /// search text. Saving adds the contact to the firm's contacts and selects it for this request.
  Widget _newContactForm(FirmData d) {
    void touched(String _) => _nctTouched = true;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Icon(PhosphorIconsRegular.userPlus, size: 18, color: AppColors.accent),
            const SizedBox(width: 9),
            const Expanded(child: Text('No matching contact: add a new one', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500))),
          ]),
          const SizedBox(height: 12),
          ScField(label: 'Name *', controller: _nctName, onChanged: touched),
          const SizedBox(height: 10),
          ScField(label: 'Phone *', controller: _nctPhone, keyboardType: TextInputType.phone, onChanged: touched),
          const SizedBox(height: 10),
          ScField(label: 'Email', controller: _nctEmail, keyboardType: TextInputType.emailAddress, onChanged: touched),
          const SizedBox(height: 10),
          ScField(label: 'Address', controller: _nctAddress, maxLines: 2, onChanged: touched),
          // Employees can only add customers; a firm admin can add a dealer too.
          if (!d.employeeMode) ...[
            const SizedBox(height: 12),
            Text('Type', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.65))),
            const SizedBox(height: 7),
            Wrap(spacing: 8, children: [
              for (final t in const ['customer', 'dealer'])
                ChoiceChip(
                  label: Text(t == 'customer' ? 'Customer' : 'Dealer'),
                  selected: _nctType == t,
                  onSelected: (_) => setState(() => _nctType = t),
                ),
            ]),
          ],
          const SizedBox(height: 14),
          ScButton(label: _nctSaving ? 'Saving…' : 'Save contact', icon: PhosphorIconsRegular.check, expand: true, onTap: _nctSaving ? null : () => _saveNewContact(d)),
        ],
      ),
    );
  }

  Future<void> _saveNewContact(FirmData d) async {
    final name = _nctName.text.trim();
    final phone = _nctPhone.text.trim();
    void say(String message, {bool error = false}) => d.session.showToast(message, error: error);
    if (name.isEmpty) return say('Enter the contact\'s name.', error: true);
    if (!isValidPhone10(phone)) return say('Enter a valid 10-digit phone number.', error: true);

    // The same number is never saved twice: use the contact that already has it.
    final existing = _contactWithPhone(d, phone);
    if (existing != null) {
      setState(() => _chooseContact(existing));
      return say('That number is already saved as ${existing['name']}. Selected.');
    }

    setState(() => _nctSaving = true);
    try {
      final res = await d.session.api.request('POST', '/api/firm-admin/contacts', body: {
        'name': name,
        'phone': phone,
        'email': _nctEmail.text.trim(),
        'address': _nctAddress.text.trim(),
        'type': d.employeeMode ? 'customer' : _nctType,
      });
      final created = res.data is Map ? Map<String, dynamic>.from(res.data as Map) : <String, dynamic>{};
      if (recordId(created).isEmpty) throw StateError('The contact was saved but the server did not say which one.');
      d.contacts.insert(0, created);
      if (mounted) setState(() => _chooseContact(created));
      say('Contact saved.');
      d.reload(['contacts']); // pick up anything the server added
    } catch (e) {
      final saved = _alreadySaved(d, e);
      if (saved == null) return say(friendlyError(e), error: true);
      if (mounted) setState(() => _chooseContact(saved));
      say('That number is already saved as ${saved['name']}. Selected.');
    } finally {
      if (mounted) setState(() => _nctSaving = false);
    }
  }

  /// Selects [contact] for this request and resets the search and the new-contact form.
  void _chooseContact(Map<String, dynamic> contact) {
    _contactId = recordId(contact);
    _contactSearchOpen = false;
    _contactQuery.clear();
    _nctName.clear();
    _nctPhone.clear();
    _nctEmail.clear();
    _nctAddress.clear();
    _nctType = 'customer';
    _nctTouched = false;
  }

  /// A product already added to this request — collapsed summary by
  /// default (matches the website's `ServicedProductCard`), tap the pencil
  /// to expand and edit its company/items in place.
  Widget _addedProductCard(FirmData d, int index) {
    final p = _products[index];
    if (!p.expanded) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${p.nameCtl.text} · ${p.modelCtl.text}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
                      Text(p.companyCtl.text, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                    ],
                  ),
                ),
                IconButton(visualDensity: VisualDensity.compact, icon: const Icon(PhosphorIconsRegular.notePencil, size: 17), onPressed: () => setState(() => p.expanded = true)),
                IconButton(visualDensity: VisualDensity.compact, icon: const Icon(PhosphorIconsRegular.trash, size: 17, color: AppColors.dangerText), onPressed: () => setState(() => _products.removeAt(index))),
              ]),
              const SizedBox(height: 4),
              Text('Qty: ${p.items.length}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
              ...p.items.map((it) => Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      '${it.snCtl.text} · ${it.probCtl.text} · ${it.inWarranty ? "In warranty" : "Out of warranty"}${_damageText(it)}',
                      style: const TextStyle(fontSize: 11.5),
                    ),
                  )),
            ],
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.accent)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('${p.nameCtl.text} · ${p.modelCtl.text}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
            const SizedBox(height: 10),
            const SectionLabel('Company', padding: EdgeInsets.only(bottom: 6)),
            if (d.companies.isEmpty)
              Text('No companies saved.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
            else
              SizedBox(
                height: 40,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: d.companies.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 8),
                  itemBuilder: (context, i) {
                    final c = d.companies[i];
                    final id = recordId(c);
                    final sel = p.companyId == id;
                    return Material(
                      color: Colors.transparent,
                      child: InkWell(
                        onTap: () => setState(() {
                          p.companyId = id;
                          p.companyCtl.text = '${c['name']}';
                        }),
                        borderRadius: BorderRadius.circular(20),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                          child: Text('${c['name']}', style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                        ),
                      ),
                    );
                  },
                ),
              ),
            const SizedBox(height: 12),
            const SectionLabel('Items', padding: EdgeInsets.only(bottom: 6)),
            ...(() {
              final product = p.productId == null ? null : d.products.firstWhere((x) => recordId(x) == p.productId, orElse: () => const {});
              final warrantyMonths = product?['warranty'] as num?;
              final baseCharge = (product?['serviceCharge'] as num?) ?? 0;
              return List.generate(p.items.length, (j) => _itemRow(p.items, j, warrantyMonths: warrantyMonths, baseServiceCharge: baseCharge, companyId: p.companyId));
            })(),
            TextButton.icon(
              onPressed: () => setState(() => p.items.add(_DraftItem())),
              icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
              label: const Text('Add unit', style: TextStyle(fontSize: 12, color: AppColors.accent)),
              style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            ),
            const SizedBox(height: 10),
            ScButton(label: 'Done', kind: ScButtonKind.secondary, expand: true, onTap: () => setState(() => p.expanded = false)),
          ],
        ),
      ),
    );
  }

  /// The persistent "add a product" form — search an existing product by
  /// model no., or fall through to creating a new product (and, if
  /// needed, a new company) inline. Mirrors the website's `ProductForm`.
  Widget _addProductForm(FirmData d) {
    final showDetail = _pickProductId != null || _creatingNewProduct;
    return Container(
      padding: const EdgeInsets.all(12),
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800, style: BorderStyle.solid)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: showDetail ? _productDetailFields(d) : [_productSearchField(d)],
      ),
    );
  }

  Widget _productSearchField(FirmData d) {
    final query = _productQuery.text.trim().toLowerCase();
    final matches = query.isEmpty
        ? const <Map<String, dynamic>>[]
        : d.products.where((p) => '${p['modelNo'] ?? ''}'.toLowerCase().contains(query) || '${p['name'] ?? ''}'.toLowerCase().contains(query)).take(20).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SectionLabel('Add a product', padding: EdgeInsets.only(bottom: 8)),
        ScSearchBar(controller: _productQuery, hint: 'Search by model no. or name', onChanged: (_) => setState(() {})),
        if (query.isNotEmpty) ...[
          const SizedBox(height: 8),
          ...matches.map((p) => Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: ScListRow(
                  title: '${p['modelNo'] ?? ''}',
                  sub: '${p['name'] ?? ''} · ${p['companyName'] ?? ''}',
                  tag: Icon(PhosphorIconsRegular.checkCircle, size: 17, color: AppColors.textMuted(0.37)),
                  icon: PhosphorIconsRegular.package,
                  meta: '',
                  onTap: () => setState(() {
                    _pickProductId = recordId(p);
                    _productQuery.clear();
                  }),
                ),
              )),
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: TextButton.icon(
              onPressed: () {
                final typed = _productQuery.text.trim();
                setState(() {
                  _creatingNewProduct = true;
                  _npModel.text = typed;
                  _productQuery.clear();
                });
              },
              icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
              label: Text(matches.isEmpty ? "No match — create this product" : 'Not the one? Create a new product', style: const TextStyle(fontSize: 12, color: AppColors.accent)),
              style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            ),
          ),
        ],
      ],
    );
  }

  List<Widget> _productDetailFields(FirmData d) {
    final selected = _pickProductId == null ? null : d.products.firstWhere((p) => recordId(p) == _pickProductId, orElse: () => const {});
    return [
      Row(children: [
        Expanded(child: Text(_pickProductId != null ? 'Selected product' : 'Create new product', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
        TextButton(onPressed: () => setState(_resetAddForm), child: const Text('Change', style: TextStyle(fontSize: 11.5, color: AppColors.accent))),
      ]),
      const SizedBox(height: 8),
      if (_pickProductId != null) ...[
        Text('${selected?['name'] ?? ''} · ${selected?['modelNo'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
        Text('${selected?['companyName'] ?? ''}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6))),
      ] else ...[
        ScField(label: 'Product name', controller: _npName),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: ScField(label: 'Model no.', controller: _npModel)),
          const SizedBox(width: 9),
          Expanded(child: ScField(label: 'Category', controller: _npCategory)),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: ScField(label: 'Warranty (months)', controller: _npWarranty)),
          const SizedBox(width: 9),
          Expanded(child: ScField(label: 'Default service charge (₹)', controller: _npServiceCharge)),
        ]),
        const SizedBox(height: 14),
        const SectionLabel('Company', padding: EdgeInsets.only(bottom: 8)),
        if (_pickCompanyId == null && !_creatingNewCompany) _companySearchField(d) else ..._companyDetailFields(d),
      ],
      const SizedBox(height: 14),
      const SectionLabel('Items', padding: EdgeInsets.only(bottom: 6)),
      ...(() {
        final warrantyMonths = selected != null ? selected['warranty'] as num? : num.tryParse(_npWarranty.text.trim());
        final baseCharge = selected != null ? ((selected['serviceCharge'] as num?) ?? 0) : (num.tryParse(_npServiceCharge.text.trim()) ?? 0);
        return List.generate(_pickItems.length, (j) => _itemRow(_pickItems, j, warrantyMonths: warrantyMonths, baseServiceCharge: baseCharge, companyId: selected?['companyId']?.toString() ?? _pickCompanyId));
      })(),
      TextButton.icon(
        onPressed: () => setState(() => _pickItems.add(_DraftItem())),
        icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
        label: const Text('Add unit', style: TextStyle(fontSize: 12, color: AppColors.accent)),
        style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
      ),
      const SizedBox(height: 14),
      Row(children: [
        Expanded(child: ScButton(label: 'Cancel', kind: ScButtonKind.secondary, onTap: () => setState(_resetAddForm))),
        const SizedBox(width: 9),
        Expanded(child: ScButton(label: _addBusy ? 'Adding…' : 'Add product to request', onTap: _addBusy ? null : () => _addProductToRequest(d))),
      ]),
    ];
  }

  Widget _companySearchField(FirmData d) {
    final query = _companyQuery.text.trim().toLowerCase();
    final matches = query.isEmpty ? const <Map<String, dynamic>>[] : d.companies.where((c) => '${c['name'] ?? ''}'.toLowerCase().contains(query)).take(20).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScSearchBar(controller: _companyQuery, hint: 'Search company name', onChanged: (_) => setState(() {})),
        if (query.isNotEmpty) ...[
          const SizedBox(height: 8),
          ...matches.map((c) => Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: ScListRow(
                  title: '${c['name'] ?? ''}',
                  sub: '${c['phone'] ?? c['contact'] ?? ''}',
                  tag: Icon(PhosphorIconsRegular.checkCircle, size: 17, color: AppColors.textMuted(0.37)),
                  icon: PhosphorIconsRegular.buildings,
                  meta: '',
                  onTap: () => setState(() {
                    _pickCompanyId = recordId(c);
                    _companyQuery.clear();
                  }),
                ),
              )),
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: TextButton.icon(
              onPressed: () {
                final typed = _companyQuery.text.trim();
                setState(() {
                  _creatingNewCompany = true;
                  _ncName.text = typed;
                  _companyQuery.clear();
                });
              },
              icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
              label: Text(matches.isEmpty ? 'No match — create this company' : 'Not the one? Create a new company', style: const TextStyle(fontSize: 12, color: AppColors.accent)),
              style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            ),
          ),
        ],
      ],
    );
  }

  List<Widget> _companyDetailFields(FirmData d) {
    final selected = _pickCompanyId == null ? null : d.companies.firstWhere((c) => recordId(c) == _pickCompanyId, orElse: () => const {});
    return [
      Row(children: [
        Expanded(child: Text(_pickCompanyId != null ? 'Selected company' : 'Create new company', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500))),
        TextButton(
          onPressed: () => setState(() {
            _pickCompanyId = null;
            _creatingNewCompany = false;
          }),
          child: const Text('Change', style: TextStyle(fontSize: 11.5, color: AppColors.accent)),
        ),
      ]),
      const SizedBox(height: 8),
      if (_pickCompanyId != null)
        Text('${selected?['name'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500))
      else ...[
        ScField(label: 'Company name', controller: _ncName),
        const SizedBox(height: 10),
        ScField(label: 'Email', controller: _ncEmail),
        const SizedBox(height: 10),
        ScField(label: 'Phone', controller: _ncPhone),
        const SizedBox(height: 10),
        ScField(label: 'Address', controller: _ncAddress, maxLines: 2),
        const SizedBox(height: 10),
        ScField(label: 'Website (optional)', controller: _ncWebsite),
      ],
    ];
  }

  /// [warrantyMonths] and [baseServiceCharge] describe the product this item belongs to —
  /// used to suggest in/out-of-warranty from the purchase date, and to derive the charge,
  /// the same way the website's `ProductForm` / `ServicedProductCard` do. Staff can still
  /// type over the suggested charge afterward; it just won't go stale silently anymore.
  Widget _itemRow(List<_DraftItem> items, int j, {num? warrantyMonths, num baseServiceCharge = 0, String? companyId}) {
    final it = items[j];
    it
      ..warrantyMonths = warrantyMonths
      ..baseServiceCharge = baseServiceCharge
      ..companyId = companyId ?? it.companyId;
    final anchor = it.anchor;
    final enforced = anchor != null && anchor.enforced;
    void applyWarranty(bool inWarranty) {
      setState(() {
        it.inWarranty = inWarranty;
        it.chargeCtl.text = inWarranty ? '0' : '$baseServiceCharge';
      });
    }
    // Replacement-lineage's inherited date still goes through this product's
    // own warranty period; installation-lineage instead carries its own
    // exclusive warranty clock, so it sets inWarranty directly — same split
    // as ServicedProductCard.tsx's applyInheritedPurchaseDate vs applyInstallationDate.
    void applyInheritedPurchaseDate() {
      final orig = it.replacementLineage?['sameCustomer']?['originalPurchaseDate'];
      if (orig == null) return;
      setState(() => it.dateCtl.text = dateInput(orig));
      applyWarranty(computeInWarranty(it.dateCtl.text, warrantyMonths));
    }
    void applyInstallationDate() {
      final l = it.installationLineage;
      if (l?['installationDate'] == null || (anchor?.readOnly ?? false)) return;
      setState(() {
        it.dateCtl.text = dateInput(l!['installationDate']);
        it.inWarranty = l['inWarranty'] == true;
        it.chargeCtl.text = it.inWarranty ? '0' : '$baseServiceCharge';
      });
    }
    final replacement = it.replacementLineage;
    final installation = it.installationLineage;
    final sameCustomer = replacement?['sameCustomer'] as Map?;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: ScField(label: 'Serial number', controller: it.snCtl, monospace: true, scan: true, onChanged: (_) => _scheduleLineageCheck(it))),
            if (items.length > 1) IconButton(visualDensity: VisualDensity.compact, icon: const Icon(PhosphorIconsRegular.trash, size: 15, color: AppColors.dangerText), onPressed: () => setState(() => items.removeAt(j))),
          ]),
          if (it.lineageLoading) ...[
            const SizedBox(height: 6),
            Text('Checking replacement history…', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
          ],
          if (replacement?['hasHistory'] == true) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(9),
              decoration: BoxDecoration(color: AppColors.warning.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.warning.withValues(alpha: 0.5))),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    sameCustomer != null
                        ? 'Issued as a replacement on ${formatDate(sameCustomer['issuedAt'])} under RMA ${sameCustomer['rmaCode'] ?? ''}.'
                        : 'This serial has prior service history under a different account.',
                    style: const TextStyle(fontSize: 11.5, height: 1.35),
                  ),
                  const SizedBox(height: 6),
                  Row(children: [
                    // With the anchor on, the server decides the date: the suggestion would only be overwritten.
                    if (sameCustomer?['originalPurchaseDate'] != null && !enforced)
                      TextButton(
                        onPressed: applyInheritedPurchaseDate,
                        style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                        child: const Text('Use this purchase date', style: TextStyle(fontSize: 11.5)),
                      ),
                    const SizedBox(width: 14),
                    TextButton(
                      onPressed: () => _showReplacementHistory(it),
                      style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                      child: const Text('View history', style: TextStyle(fontSize: 11.5)),
                    ),
                  ]),
                ],
              ),
            ),
          ],
          if (installation?['installed'] == true && !(anchor?.readOnly ?? false)) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(9),
              decoration: BoxDecoration(color: AppColors.success.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.success.withValues(alpha: 0.5))),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'We installed this unit on ${formatDate(installation!['installationDate'])} (installation ${installation['installationCode'] ?? ''}) — exclusive ${installation['warrantyMonths'] ?? ''}-month warranty, currently ${installation['inWarranty'] == true ? 'in warranty' : 'out of warranty'}.',
                    style: const TextStyle(fontSize: 11.5, height: 1.35),
                  ),
                  const SizedBox(height: 6),
                  TextButton(
                    onPressed: applyInstallationDate,
                    style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                    child: const Text('Use installation date', style: TextStyle(fontSize: 11.5)),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 8),
          ScField(label: 'Fault description', controller: it.probCtl, maxLines: 2),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: ScField(
                label: anchor?.readOnly ?? false ? 'Purchase date (locked)' : 'Purchase date *',
                controller: it.dateCtl,
                hint: 'YYYY-MM-DD',
                readOnly: anchor?.readOnly ?? false,
                onChanged: (v) => applyWarranty(computeInWarranty(v.trim(), warrantyMonths)),
              ),
            ),
            const SizedBox(width: 9),
            Expanded(child: ScField(label: 'Charge (₹)', controller: it.chargeCtl)),
          ]),
          SerialAnchorNote(
            anchor: anchor,
            onCorrected: (fresh) {
              setState(() {
                it.anchor = fresh;
                if (fresh.purchaseDate != null && !it.isClosed) it.dateCtl.text = _isoDay(fresh.purchaseDate!);
              });
              _checkAnchor(it);
            },
          ),
          const SizedBox(height: 8),
          Row(children: [
            _warrChip('In warranty', it.inWarranty, () => applyWarranty(true)),
            const SizedBox(width: 8),
            _warrChip('Out of warranty', !it.inWarranty, () => applyWarranty(false)),
          ]),
          const SizedBox(height: 6),
          FormTick('Water damage', value: it.waterDamage, onTap: () => setState(() => it.waterDamage = !it.waterDamage)),
          FormTick('Physical damage', value: it.physicalDamage, onTap: () => setState(() => it.physicalDamage = !it.physicalDamage)),
          if (it.waterDamage || it.physicalDamage)
            const FormHint('The RMA slip will say that charges may apply, and that the final amount is known only after the repair.', warning: true),
        ],
      ),
    );
  }

  Widget _warrChip(String label, bool selected, VoidCallback onTap) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
          decoration: BoxDecoration(border: Border.all(color: selected ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
          child: Text(label, style: TextStyle(fontSize: 11, color: selected ? AppColors.accent : AppColors.textMuted(0.6))),
        ),
      ),
    );
  }
}
