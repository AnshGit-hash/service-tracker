import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/status_forms.dart';
import 'package:smart_care_flutter/core/status_rules.dart';

/// The app's status rules against examples worked out by the website's code
/// (`tests/unit/mobile-status-forms.test.ts` writes the file).
void main() {
  final fixtures = jsonDecode(File('test/fixtures/status_forms.json').readAsStringSync()) as Map<String, dynamic>;
  List<Map<String, dynamic>> cases(String name) => (fixtures[name] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  final centers = cases('centers');
  final stock = cases('stock');

  CenterValue center(Map c) => CenterValue(registered: c['mode'] == 'registered', selectedId: c['selectedId'] as String, name: c['name'] as String, phone: c['phone'] as String, address: c['address'] as String);
  Map<String, dynamic> centerJson(CenterValue c) => {'mode': c.registered ? 'registered' : 'manual', 'selectedId': c.selectedId, 'name': c.name, 'phone': c.phone, 'address': c.address};
  List<Map<String, dynamic>> linesJson(StatusForm f) => [for (final l in f.lines) {'name': l.name, 'cost': l.cost}];

  StatusForm form(Map j) => StatusForm()
    ..center = center(j['center'] as Map)
    ..handCarry = j['handCarry'] as bool
    ..courierName = j['courierName'] as String
    ..docketNumber = j['docketNumber'] as String
    ..personName = j['personName'] as String
    ..courierCharge = j['courierCharge'] as String
    ..lines = [for (final l in j['lines'] as List) RepairLine(l['name'] as String, l['cost'] as String)]
    ..engineerName = j['engineerName'] as String
    ..notes = j['notes'] as String
    ..billDetails = j['billDetails'] as String
    ..finalEstimate = j['finalEstimate'] as String
    ..informCustomer = j['informCustomer'] as bool
    ..waterDamage = j['waterDamage'] as bool
    ..physicalDamage = j['physicalDamage'] as bool
    ..replaced = j['replaced'] as bool? ?? false
    ..fromStock = j['fromStock'] as bool? ?? false
    ..stockId = j['stockId'] as String? ?? ''
    ..newSerial = j['newSerial'] as String
    ..customerPayableCharge = j['customerPayableCharge'] as String
    ..otherCharges = j['otherCharges'] as String
    ..chargeNotes = j['chargeNotes'] as String
    ..handoverNotes = j['handoverNotes'] as String
    ..sentByCourier = j['sentByCourier'] as bool
    ..receivedByName = j['receivedByName'] as String
    ..receivedByPhone = j['receivedByPhone'] as String
    ..handoverCourier = j['handoverCourier'] as String
    ..handoverDocket = j['handoverDocket'] as String
    ..amountCollectedNow = j['amountCollectedNow'] as String? ?? ''
    ..paymentMode = j['paymentMode'] as String? ?? 'cash'
    ..paymentReference = j['paymentReference'] as String? ?? ''
    ..reason = j['reason'] as String
    ..payer = j['payer'] as String?
    ..payerReason = j['payerReason'] as String
    ..custom = [for (final c in j['custom'] as List? ?? const []) CustomField(c['key'] as String, c['value'] as String, storedKey: c['storedKey'] as String?)];

  /// The fields an opened entry fills in, by the names of the example file.
  Map<String, dynamic> formJson(StatusForm f) => {
        'center': centerJson(f.center),
        'handCarry': f.handCarry,
        'courierName': f.courierName,
        'docketNumber': f.docketNumber,
        'personName': f.personName,
        'courierCharge': f.courierCharge,
        'lines': linesJson(f),
        'engineerName': f.engineerName,
        'notes': f.notes,
        'billDetails': f.billDetails,
        'finalEstimate': f.finalEstimate,
        'informCustomer': f.informCustomer,
        'waterDamage': f.waterDamage,
        'physicalDamage': f.physicalDamage,
        'newSerial': f.newSerial,
        'customerPayableCharge': f.customerPayableCharge,
        'otherCharges': f.otherCharges,
        'chargeNotes': f.chargeNotes,
        'handoverNotes': f.handoverNotes,
        'sentByCourier': f.sentByCourier,
        'receivedByName': f.receivedByName,
        'receivedByPhone': f.receivedByPhone,
        'handoverCourier': f.handoverCourier,
        'handoverDocket': f.handoverDocket,
        'reason': f.reason,
        'payer': f.payer,
        'payerReason': f.payerReason,
        'custom': [for (final c in f.custom) {'key': c.key, 'value': c.value, if (c.storedKey != null) 'storedKey': c.storedKey}],
      };
  Map<String, dynamic> resultJson(BuildResult r) => r.ok ? {'details': r.details} : {'error': r.error};
  List<Map<String, dynamic>> rowsJson(Object? details) => [for (final r in historyDetailRows(details)) {'label': r.label, 'text': r.text, 'href': r.href}];

  test('the statuses that are offered, and their names', () {
    for (final c in cases('next')) {
      expect(nextStatusesFor(c['status'], onChallan: c['onChallan']), c['expected'], reason: '$c');
      if (c['name'] != null) expect(rmaStatusName(c['status']), c['name']);
    }
  });

  test('who is offered Undo or Reopen', () {
    for (final c in cases('undo')) {
      expect(canUndoUnit(c['item'] as Map, c['role'] as String), c['expected'], reason: '$c');
    }
  });

  test('a new row: what is stored, what is refused, who is suggested to pay', () {
    for (final (i, c) in cases('add').indexed) {
      final status = c['status'] as String;
      final f = form(c['form'] as Map);
      final want = c['expected'] as Map;
      final findsDamage = status == 'in_house_repair' || status == 'back_from_service';
      final unit = findsDamage ? unitWithDamage(c['unit'] as Map, f) : c['unit'] as Map;
      final ctx = FormContext(defaultPayer: defaultChargeTo(unit), centers: centers, stock: stock, serialNumber: 'SN-1', estimateOnBill: c['estimateOnBill'] as bool);
      final chargeTo = f.payer ?? ctx.defaultPayer;
      final why = 'example $i: ${jsonEncode(c)}';
      expect(ctx.defaultPayer, want['defaultPayer'], reason: why);
      expect(whoPaysHint(unit), want['hint'], reason: why);
      expect(whoPaysReasonRequired(chargeTo, ctx), want['reasonRequired'], reason: why);
      if (want['preview'] != null) {
        expect(closingAmount(f, withLines: status == 'closed' && !f.replaced), want['amount'], reason: why);
        final preview = closingPreview(status, f, chargeTo, ctx);
        expect(preview.details, want['preview'], reason: why);
        expect(preview.status, status == 'same_day_replacement' || f.replaced ? 'same_day_replacement' : 'closed');
      } else if (want['amount'] != null) {
        expect(backFromServiceAmount(f), want['amount'], reason: why);
      }
      expect(resultJson(buildStatusDetails(status, f, chargeTo, ctx)), want['result'], reason: why);
    }
  });

  test('a stored row: how it opens, and what an edit sends back', () {
    for (final (i, c) in cases('edit').indexed) {
      final want = c['expected'] as Map;
      final service = {
        'servicedProducts': [
          {
            'items': [c['unit']],
          },
        ],
      };
      final why = 'example $i: ${jsonEncode(c)}';
      final opened = openEntry(service, c['update'] as Map, centers, estimateOnBill: c['estimateOnBill'] as bool);
      expect(opened.kind, want['kind'], reason: why);
      expect(opened.serial, want['serial'], reason: why);
      expect(opened.hasCenter, want['hasCenter'], reason: why);
      expect({'lines': opened.shows.lines, 'payableCharge': opened.shows.payableCharge, 'otherCharges': opened.shows.otherCharges, 'handoverNotes': opened.shows.handoverNotes}, want['shows'], reason: why);
      expect(formJson(opened.opening), want['opening'], reason: why);
      expect(opened.storedAmount, want['storedAmount'], reason: why);

      final f = form(c['form'] as Map);
      final payer = payerOfEntry(opened, f, centers: centers);
      expect(entryAmount(opened, f), want['amount'], reason: why);
      expect(payer.chargeTo, want['chargeTo'], reason: why);
      expect(payer.asked, want['asked'], reason: why);
      expect(payer.reasonRequired, want['reasonRequired'], reason: why);
      expect(payer.hint, want['hint'], reason: why);
      expect(resultJson(buildEntryDetails(opened, f, centers)), want['result'], reason: why);
    }
  });

  test('what a form starts with from the last trip, and how the history reads', () {
    for (final (i, c) in cases('history').indexed) {
      final updates = (c['statusUpdates'] as List).cast<Map>();
      final want = c['expected'] as Map;
      final why = 'example $i: ${jsonEncode(c)}';
      Map<String, dynamic> carrier(StatusForm f) => {'handCarry': f.handCarry, 'courierName': f.courierName, 'docketNumber': f.docketNumber, 'personName': f.personName, 'courierCharge': f.courierCharge};

      final out = StatusForm();
      final sent = prefillOutbound(out, updates, 'SN-1');
      expect(sent.carried == CarriedForward.nothing ? null : {...carrier(out), 'carried': sent.carried.name, 'center': centerJson(readServiceCenter(sent.details, centers))}, want['outbound'], reason: why);

      final back = StatusForm();
      final carried = prefillInbound(back, updates, 'SN-1');
      expect(carried == CarriedForward.nothing ? null : {...carrier(back), 'lines': linesJson(back), 'carried': carried.name}, want['inbound'], reason: why);

      expect(currentRepairEntry({'serialNumber': 'SN-1', 'status': 'in_house_repair'}, updates, 'employee')?['id'], want['repairEntry'], reason: why);
      expect([for (final u in updates) canEditEntry(u, 'firmAdmin')], want['editable'], reason: why);
      expect([for (final u in updates) rowsJson(u['details'])], want['rows'], reason: why);
    }
  });

  test('odd details still read in plain words', () {
    for (final c in cases('details')) {
      expect(rowsJson(c['details']), c['expected'], reason: jsonEncode(c));
    }
  });

  test('a new service center does not take the phone of a saved one', () {
    for (final c in cases('newCenter')) {
      expect(centerJson(toNewServiceCenter(center(c['value'] as Map), centers)), c['expected'], reason: jsonEncode(c));
    }
  });
}
