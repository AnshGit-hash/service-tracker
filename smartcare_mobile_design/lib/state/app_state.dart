import 'package:flutter/material.dart';
import '../data/mock_data.dart';
import '../models/enums.dart';
import '../models/models.dart';
import 'role_meta.dart';

/// A queued toast message. The UI layer drains this via a listener and
/// shows a SnackBar — kept in state so any mutation (including ones fired
/// from deep inside a sheet) can raise one without a BuildContext.
class ToastRequest {
  ToastRequest(this.message, this.icon);
  final String message;
  final IconData? icon;
}

/// Single source of truth for the whole demo app: session, mock data, and
/// every mutation. A real app would replace the in-memory lists with a
/// repository backed by an API, but the shape of the mutations stays the
/// same.
class AppState extends ChangeNotifier {
  AppRole? role;
  bool get signedIn => role != null;
  bool online = true;

  final rmas = MockData.rmas();
  final jobs = MockData.jobs();
  final stock = MockData.stock();
  final challans = MockData.challans();
  final alerts = MockData.alerts();
  final team = MockData.team();
  final firms = MockData.firms();
  final inquiries = MockData.inquiries();
  final payments = MockData.payments();
  final prerma = MockData.prerma();
  final contacts = MockData.contacts();
  final catalog = MockData.catalog();
  final queue = <SyncQueueItem>[];

  int _rmaSeq = 4473;
  int _challanSeq = 232;
  int _preRmaSeq = 8851;
  int _jobSeq = 187;

  RoleMeta get me => kRoleMeta[role!]!;

  final ValueNotifier<ToastRequest?> toast = ValueNotifier(null);

  void showToast(String message, {IconData? icon}) {
    toast.value = ToastRequest(message, icon);
  }

  // ── session ────────────────────────────────────────────────────────────

  void signIn(AppRole r) {
    role = r;
    notifyListeners();
  }

  void signOut() {
    role = null;
    notifyListeners();
  }

  void setOnline(bool v) {
    online = v;
    notifyListeners();
    if (v && queue.isNotEmpty) {
      showToast('Back online · ${queue.length} change${queue.length == 1 ? '' : 's'} waiting to sync');
    }
  }

  /// Every mutating action funnels through here: if offline, the action is
  /// queued instead of executed.
  bool queueOrRun(String label, VoidCallback fn) {
    if (!online) {
      queue.add(SyncQueueItem(label: label, at: DateTime.now()));
      showToast('Queued offline — $label', icon: Icons.cloud_off);
      notifyListeners();
      return false;
    }
    fn();
    return true;
  }

  void syncNow() {
    final n = queue.length;
    queue.clear();
    online = true;
    notifyListeners();
    showToast(n == 0 ? 'Everything is synced' : '$n change${n == 1 ? '' : 's'} synced');
  }

  // ── RMA mutations ─────────────────────────────────────────────────────

  Rma rmaById(String id) => rmas.firstWhere((r) => r.id == id);

  void applyStatus(String rmaId, List<String> serials, RmaStatus status, String note) {
    queueOrRun('${serials.length} item${serials.length == 1 ? '' : 's'} → ${status.label}', () {
      final rma = rmaById(rmaId);
      for (final p in rma.products) {
        for (final u in p.items) {
          if (serials.contains(u.sn)) u.status = status;
        }
      }
      rma.timeline.insert(0, TimelineEntry(status: status, at: _now(), by: me.name, note: note));
      for (final su in stock) {
        if (serials.contains(su.sn)) su.status = status;
      }
      showToast('Status updated · ${status.label}', icon: Icons.check_circle_outline);
      notifyListeners();
    });
  }

  // ── Challans ──────────────────────────────────────────────────────────

  void createChallan({required String centre, required List<String> serials, required String transporter, required String lr, required List<String> rmaCodes}) {
    queueOrRun('Challan created', () {
      _challanSeq++;
      final no = 'ZOL/CH/${_challanSeq.toString().padLeft(4, '0')}';
      challans.insert(0, Challan(
        id: 'c${DateTime.now().millisecondsSinceEpoch}',
        no: no,
        centre: centre,
        dir: ChallanDirection.outward,
        created: _today(),
        status: ChallanStatus.sent,
        count: serials.length,
        transport: transporter.isEmpty ? 'Hand delivery' : '$transporter${lr.isEmpty ? '' : ' · LR $lr'}',
        rmas: rmaCodes,
      ));
      for (final su in stock) {
        if (serials.contains(su.sn)) su.status = RmaStatus.goneForService;
      }
      for (final rma in rmas) {
        if (rma.allUnits.any((u) => serials.contains(u.sn))) {
          for (final u in rma.allUnits) {
            if (serials.contains(u.sn)) u.status = RmaStatus.goneForService;
          }
          rma.timeline.insert(0, TimelineEntry(status: RmaStatus.goneForService, at: _now(), by: me.name, note: 'Challan $no to $centre'));
          rma.centre = centre;
        }
      }
      showToast('$no created · PDF ready', icon: Icons.description_outlined);
      notifyListeners();
    });
  }

  void receiveChallan(String challanId) {
    queueOrRun('Challan received', () {
      final c = challans.firstWhere((c) => c.id == challanId);
      c.status = ChallanStatus.received;
      showToast('${c.count} item(s) received into stock', icon: Icons.inbox_outlined);
      notifyListeners();
    });
  }

  // ── Jobs ──────────────────────────────────────────────────────────────

  Job jobById(String id) => jobs.firstWhere((j) => j.id == id);

  void advanceJob(String jobId, JobStatus next, {String? note}) {
    queueOrRun('Job → ${next.label}', () {
      final j = jobById(jobId);
      j.status = next;
      showToast('Job updated · ${next.label}', icon: Icons.check_circle_outline);
      notifyListeners();
    });
  }

  void escalateJob(String jobId) {
    queueOrRun('Job escalated', () {
      final j = jobById(jobId);
      j.status = JobStatus.escalated;
      alerts.insert(0, AppAlert(id: 'a${DateTime.now().millisecondsSinceEpoch}', title: 'Job ${j.ticket} escalated by ${me.name}', sub: 'Reason: escalated from the field', read: false, kind: AlertKind.onsite));
      showToast('Escalated — firm admin notified', icon: Icons.warning_amber_outlined);
      notifyListeners();
    });
  }

  void assignJob(String jobId, String engineerName) {
    queueOrRun('Job assigned', () {
      final j = jobById(jobId);
      j.engineer = engineerName;
      if (j.status == JobStatus.unassigned) j.status = JobStatus.assigned;
      showToast('Assigned to $engineerName', icon: Icons.person_outline);
      notifyListeners();
    });
  }

  void createJob({required String name, required String phone, required String addr, required String problem}) {
    queueOrRun('On-site ticket created', () {
      _jobSeq++;
      final ticket = 'OS-2026-${_jobSeq.toString().padLeft(4, '0')}';
      jobs.insert(0, Job(id: 'j${DateTime.now().millisecondsSinceEpoch}', ticket: ticket, name: name, phone: phone, addr: addr, problem: problem, status: JobStatus.unassigned, priority: JobPriority.medium, engineer: null, slot: 'Unscheduled', km: 0, charge: 0, amc: false));
      showToast('On-site ticket created · $ticket', icon: Icons.check_circle_outline);
      notifyListeners();
    });
  }

  // ── Alerts ────────────────────────────────────────────────────────────

  int get unreadAlerts => alerts.where((a) => !a.read).length;

  void markAlertRead(String id) {
    alerts.firstWhere((a) => a.id == id).read = true;
    notifyListeners();
  }

  void markAllAlertsRead() {
    for (final a in alerts) {
      a.read = true;
    }
    notifyListeners();
    showToast('All caught up');
  }

  // ── Team ──────────────────────────────────────────────────────────────

  void toggleTeamActive(String id) {
    final t = team.firstWhere((t) => t.id == id);
    t.active = !t.active;
    showToast(t.active ? '${t.name} activated' : '${t.name} deactivated', icon: Icons.toggle_on_outlined);
    notifyListeners();
  }

  void addTeamMember({required String name, required String phone, required TeamRole role, required String area}) {
    team.insert(0, TeamMember(id: 't${DateTime.now().millisecondsSinceEpoch}', name: name, phone: phone, role: role, area: area, active: true, open: 0));
    showToast('Account created · credentials sent by SMS', icon: Icons.person_add_alt_outlined);
    notifyListeners();
  }

  // ── Firms / inquiries / payments (masterAdmin) ───────────────────────

  void approveInquiry(String inquiryId) {
    final i = inquiries.firstWhere((i) => i.id == inquiryId);
    inquiries.removeWhere((x) => x.id == inquiryId);
    firms.insert(0, Firm(id: 'f${DateTime.now().millisecondsSinceEpoch}', name: i.firm, city: i.city, admin: i.name, tier: i.tier, expiry: '04 Sep 2027', used: 0, status: FirmStatus.active));
    showToast('${i.firm} created · SMS sent with a temporary password', icon: Icons.verified_outlined);
    notifyListeners();
  }

  void markInquiryContacted(String inquiryId) {
    inquiries.firstWhere((i) => i.id == inquiryId).status = InquiryStatus.contacted;
    showToast('Marked as contacted');
    notifyListeners();
  }

  void rejectInquiry(String inquiryId) {
    inquiries.removeWhere((i) => i.id == inquiryId);
    showToast('Inquiry rejected');
    notifyListeners();
  }

  void recordPayment({required String firm, required num amount, required String mode, String desc = 'Subscription renewal'}) {
    payments.insert(0, Payment(id: 'p${DateTime.now().millisecondsSinceEpoch}', firm: firm, desc: desc, amount: amount, mode: mode, at: _today(), status: PaymentStatus.paid));
    final f = firms.where((f) => f.name == firm);
    if (f.isNotEmpty) {
      f.first.status = FirmStatus.active;
    }
    showToast('Payment recorded · receipt generated', icon: Icons.receipt_long_outlined);
    notifyListeners();
  }

  // ── Pre-RMA ───────────────────────────────────────────────────────────

  void createPreRma({required String product, required String sn, required String prob}) {
    _preRmaSeq++;
    final code = 'PRE-$_preRmaSeq';
    prerma.insert(0, PreRma(id: 'pr${DateTime.now().millisecondsSinceEpoch}', code: code, product: product, sn: sn, prob: prob, status: PreRmaStatus.pending, rma: null, at: _today()));
    showToast('$code raised · show it at the counter', icon: Icons.qr_code);
    notifyListeners();
  }

  // ── New-RMA intake wizard ────────────────────────────────────────────

  Rma submitWizard({required Contact contact, required List<WizardDraftUnit> items, required String billRef}) {
    _rmaSeq++;
    final code = '2026-ZOL$_rmaSeq';
    final byModel = <String, List<WizardDraftUnit>>{};
    for (final it in items) {
      byModel.putIfAbsent('${it.name}|${it.model}', () => []).add(it);
    }
    final products = byModel.entries.map((e) {
      final first = e.value.first;
      final brand = catalog.firstWhere((c) => c.name == first.name, orElse: () => CatalogItem(name: first.name, model: first.model, brand: 'Hikvision')).brand;
      return Product(
        name: first.name,
        model: first.model,
        brand: brand,
        items: e.value.map((u) => Unit(sn: u.sn, prob: u.prob, warr: u.warr, charge: 0, status: RmaStatus.inForService)).toList(),
      );
    }).toList();

    final rma = Rma(
      id: 'r${DateTime.now().millisecondsSinceEpoch}',
      rma: code,
      who: contact.name,
      type: contact.type,
      phone: contact.phone,
      addr: contact.city,
      created: _today(),
      bill: billRef.isEmpty ? '—' : billRef,
      charge: 0,
      employee: me.name,
      centre: '—',
      mine: false,
      products: products,
      timeline: [
        TimelineEntry(status: RmaStatus.inForService, at: _now(), by: me.name, note: '${items.length} item${items.length == 1 ? '' : 's'} received against ${billRef.isEmpty ? 'no bill reference' : 'bill $billRef'}'),
      ],
    );
    rmas.insert(0, rma);
    for (final u in items) {
      stock.insert(0, StockUnit(sn: u.sn, name: u.name, model: u.model, where: 'Intake rack', rma: code, status: RmaStatus.inForService));
    }
    showToast('RMA $code created · slip sent on WhatsApp', icon: Icons.check_circle_outline);
    notifyListeners();
    return rma;
  }

  // ── helpers ───────────────────────────────────────────────────────────

  String _today() => '04 Sep 2026';
  String _now() => '04 Sep, ${TimeOfDay.now().hour.toString().padLeft(2, '0')}:${TimeOfDay.now().minute.toString().padLeft(2, '0')}';
}
