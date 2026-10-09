import '../models/enums.dart';
import '../models/models.dart';

/// Seed / demo dataset — transcribed from the original design's `seed()`.
class MockData {
  static List<Rma> rmas() => [
        Rma(
          id: 'r1',
          rma: '2026-ZOL4471',
          who: 'Rahul Verma',
          type: RmaOwnerType.customer,
          phone: '+91 98765 43210',
          addr: '14, Vijay Nagar, Indore 452010',
          created: '02 Sep 2026',
          bill: 'ZOL/25-26/8841',
          charge: 1450,
          employee: 'Neha Sharma',
          centre: 'HikCare Nagpur',
          mine: true,
          products: [
            Product(
              name: 'Hikvision DS-2CD1043G0',
              model: 'DS-2CD1043G0-I',
              brand: 'Hikvision',
              items: [
                Unit(sn: 'C1148829371', prob: 'No IR at night, blurry frame', warr: true, charge: 0, status: RmaStatus.inHouseRepair),
                Unit(sn: 'C1148829372', prob: 'Ethernet port loose', warr: true, charge: 0, status: RmaStatus.goneForService),
              ],
            ),
            Product(
              name: 'CP Plus 4Ch DVR',
              model: 'CP-UVR-0401E1-HC',
              brand: 'CP Plus',
              items: [
                Unit(sn: 'CP9930041', prob: 'HDD not detected', warr: false, charge: 1450, status: RmaStatus.inHouseRepair),
              ],
            ),
          ],
          timeline: [
            TimelineEntry(status: RmaStatus.inForService, at: '02 Sep, 11:04', by: 'Neha Sharma', note: '3 items received against bill ZOL/25-26/8841'),
            TimelineEntry(status: RmaStatus.goneForService, at: '03 Sep, 09:20', by: 'Neha Sharma', note: 'Challan ZOL/CH/0231 to HikCare Nagpur'),
            TimelineEntry(status: RmaStatus.inHouseRepair, at: '03 Sep, 17:45', by: 'HikCare Nagpur', note: 'Sensor board replaced on 2 units, DVR under test'),
          ],
        ),
        Rma(
          id: 'r2',
          rma: '2026-ZOL4468',
          who: 'Ambika Traders',
          type: RmaOwnerType.dealer,
          phone: '+91 93000 21188',
          addr: 'MG Road, Bhopal 462003',
          created: '29 Aug 2026',
          bill: 'ZOL/25-26/8802',
          charge: 0,
          employee: 'Neha Sharma',
          centre: 'HikCare Nagpur',
          mine: false,
          products: [
            Product(
              name: 'Dahua IPC-HFW2431S',
              model: 'IPC-HFW2431S-S-S2',
              brand: 'Dahua',
              items: [
                Unit(sn: 'DH77120455', prob: 'Dead on arrival', warr: true, charge: 0, status: RmaStatus.backFromService),
              ],
            ),
          ],
          timeline: [
            TimelineEntry(status: RmaStatus.inForService, at: '29 Aug, 15:12', by: 'Neha Sharma', note: 'Logged at intake'),
            TimelineEntry(status: RmaStatus.goneForService, at: '30 Aug, 10:00', by: 'Neha Sharma', note: 'Challan ZOL/CH/0228'),
            TimelineEntry(status: RmaStatus.backFromService, at: '01 Sep, 12:30', by: 'HikCare Nagpur', note: 'Unit replaced under warranty — ready for collection'),
          ],
        ),
        Rma(
          id: 'r3',
          rma: '2026-ZOL4455',
          who: 'Rahul Verma',
          type: RmaOwnerType.customer,
          phone: '+91 98765 43210',
          addr: '14, Vijay Nagar, Indore 452010',
          created: '18 Aug 2026',
          bill: 'ZOL/25-26/8710',
          charge: 600,
          employee: 'Vikas Jain',
          centre: 'In-house',
          mine: true,
          products: [
            Product(
              name: 'CP Plus Bullet Camera',
              model: 'CP-USC-TA24PL2',
              brand: 'CP Plus',
              items: [
                Unit(sn: 'CP8811093', prob: 'Power adapter burnt', warr: false, charge: 600, status: RmaStatus.closed),
              ],
            ),
          ],
          timeline: [
            TimelineEntry(status: RmaStatus.inForService, at: '18 Aug, 10:20', by: 'Vikas Jain', note: 'Estimate ₹600 approved'),
            TimelineEntry(status: RmaStatus.inHouseRepair, at: '18 Aug, 16:00', by: 'Vikas Jain', note: 'Adapter replaced, bench tested 4 hrs'),
            TimelineEntry(status: RmaStatus.closed, at: '20 Aug, 11:15', by: 'Vikas Jain', note: 'Delivered — OTP 4417 verified, ₹600 collected (UPI)'),
          ],
        ),
        Rma(
          id: 'r4',
          rma: '2026-ZOL4472',
          who: 'Shree Electronics',
          type: RmaOwnerType.dealer,
          phone: '+91 90909 11223',
          addr: 'Sitabuldi, Nagpur 440012',
          created: '04 Sep 2026',
          bill: 'ZOL/25-26/8849',
          charge: 0,
          employee: 'Neha Sharma',
          centre: '—',
          mine: false,
          products: [
            Product(
              name: 'Hikvision NVR 8Ch',
              model: 'DS-7108NI-Q1/8P',
              brand: 'Hikvision',
              items: [
                Unit(sn: 'NV4410882', prob: 'Boot loop after firmware update', warr: true, charge: 0, status: RmaStatus.inForService),
                Unit(sn: 'NV4410883', prob: 'Two channels dead', warr: true, charge: 0, status: RmaStatus.inForService),
              ],
            ),
          ],
          timeline: [
            TimelineEntry(status: RmaStatus.inForService, at: '04 Sep, 09:48', by: 'Neha Sharma', note: '2 NVRs logged, awaiting challan'),
          ],
        ),
        Rma(
          id: 'r5',
          rma: '2026-ZOL4460',
          who: 'Mohit Kale',
          type: RmaOwnerType.customer,
          phone: '+91 88991 77220',
          addr: 'Wardha Road, Nagpur',
          created: '25 Aug 2026',
          bill: '—',
          charge: 0,
          employee: 'Vikas Jain',
          centre: 'HikCare Nagpur',
          mine: false,
          products: [
            Product(
              name: 'Dahua Dome Camera',
              model: 'DH-HAC-T1A21P',
              brand: 'Dahua',
              items: [
                Unit(sn: 'DH55019922', prob: 'Physical damage — lens cracked', warr: false, charge: 0, status: RmaStatus.rejectedForService),
              ],
            ),
          ],
          timeline: [
            TimelineEntry(status: RmaStatus.inForService, at: '25 Aug, 13:00', by: 'Vikas Jain', note: 'Logged for inspection'),
            TimelineEntry(status: RmaStatus.rejectedForService, at: '26 Aug, 11:40', by: 'Vikas Jain', note: 'Physical damage — warranty void, customer informed'),
          ],
        ),
      ];

  static List<Job> jobs() => [
        Job(
          id: 'j1', ticket: 'OS-2026-0184', name: 'Sunrise Apartments', phone: '+91 99887 66554',
          addr: 'B-Wing, Sunrise Apartments, Wardha Rd, Nagpur',
          problem: '6 of 16 cameras offline since the power cut. NVR beeping.',
          status: JobStatus.assigned, priority: JobPriority.high, engineer: 'Kartik Rao',
          slot: 'Today, 11:00 – 13:00', km: 4.2, charge: 0, amc: true,
        ),
        Job(
          id: 'j2', ticket: 'OS-2026-0185', name: 'Nakshatra Hotel', phone: '+91 91234 55667',
          addr: 'Ramdaspeth, Nagpur 440010',
          problem: 'Reception monitor shows no signal on channel 3 and 4.',
          status: JobStatus.reached, priority: JobPriority.medium, engineer: 'Kartik Rao',
          slot: 'Today, 14:00 – 15:30', km: 7.8, charge: 0, amc: false,
        ),
        Job(
          id: 'j3', ticket: 'OS-2026-0181', name: 'Gokul Provisions', phone: '+91 98220 44112',
          addr: 'Itwari Market, Nagpur',
          problem: 'Requesting 2 extra cameras at the loading bay.',
          status: JobStatus.inProgress, priority: JobPriority.low, engineer: 'Kartik Rao',
          slot: 'Tomorrow, 10:00', km: 11.4, charge: 2400, amc: false,
        ),
        Job(
          id: 'j4', ticket: 'OS-2026-0176', name: 'Deshmukh Residence', phone: '+91 70450 99001',
          addr: 'Dharampeth, Nagpur',
          problem: 'Mobile app not showing live view after router change.',
          status: JobStatus.closed, priority: JobPriority.medium, engineer: 'Kartik Rao',
          slot: '02 Sep, 16:00', km: 3.1, charge: 500, amc: false,
        ),
        Job(
          id: 'j5', ticket: 'OS-2026-0186', name: 'Vaibhav Industries', phone: '+91 96570 12345',
          addr: 'MIDC Hingna, Nagpur',
          problem: 'Gate barrier integration failing intermittently.',
          status: JobStatus.unassigned, priority: JobPriority.high, engineer: null,
          slot: 'Unscheduled', km: 18.9, charge: 0, amc: true,
        ),
      ];

  static List<StockUnit> stock() => [
        StockUnit(sn: 'C1148829371', name: 'Hikvision DS-2CD1043G0', model: 'DS-2CD1043G0-I', where: 'At HikCare Nagpur', rma: '2026-ZOL4471', status: RmaStatus.goneForService),
        StockUnit(sn: 'DH77120455', name: 'Dahua IPC-HFW2431S', model: 'IPC-HFW2431S-S-S2', where: 'Shelf B2 · ready', rma: '2026-ZOL4468', status: RmaStatus.backFromService),
        StockUnit(sn: 'CP9930041', name: 'CP Plus 4Ch DVR', model: 'CP-UVR-0401E1-HC', where: 'Bench 1 · in-house', rma: '2026-ZOL4471', status: RmaStatus.inHouseRepair),
        StockUnit(sn: 'NV4410882', name: 'Hikvision NVR 8Ch', model: 'DS-7108NI-Q1/8P', where: 'Intake rack', rma: '2026-ZOL4472', status: RmaStatus.inForService),
        StockUnit(sn: 'RS-DH-0091', name: 'Dahua Dome (replacement)', model: 'DH-HAC-T1A21P', where: 'Replacement stock · free', rma: '—', status: RmaStatus.sameDayReplacement),
      ];

  static List<Challan> challans() => [
        Challan(id: 'c1', no: 'ZOL/CH/0231', centre: 'HikCare Nagpur', dir: ChallanDirection.outward, created: '03 Sep 2026', status: ChallanStatus.sent, count: 3, transport: 'VRL Logistics · LR 88412', rmas: ['2026-ZOL4471']),
        Challan(id: 'c2', no: 'ZOL/CH/0230', centre: 'Dahua Care Pune', dir: ChallanDirection.outward, created: '31 Aug 2026', status: ChallanStatus.received, count: 5, transport: 'Hand delivery', rmas: ['2026-ZOL4463', '2026-ZOL4465']),
        Challan(id: 'c3', no: 'HKC/RT/0119', centre: 'HikCare Nagpur', dir: ChallanDirection.inward, created: '01 Sep 2026', status: ChallanStatus.awaitingReceipt, count: 2, transport: 'VRL Logistics · LR 88220', rmas: ['2026-ZOL4468']),
      ];

  static List<AppAlert> alerts() => [
        AppAlert(id: 'a1', title: 'RMA 2026-ZOL4471 moved to Under repair', sub: 'HikCare Nagpur · 03 Sep, 17:45', read: false, kind: AlertKind.status),
        AppAlert(id: 'a2', title: 'Challan HKC/RT/0119 arriving — 2 items to receive', sub: 'Inward · 01 Sep', read: false, kind: AlertKind.challan),
        AppAlert(id: 'a3', title: 'Monthly request limit at 84% (168 / 200)', sub: 'Advanced plan · renews 30 Sep', read: true, kind: AlertKind.billing),
        AppAlert(id: 'a4', title: 'Job OS-2026-0186 escalated by Kartik Rao', sub: 'Reason: gate controller out of scope', read: true, kind: AlertKind.onsite),
      ];

  static List<TeamMember> team() => [
        TeamMember(id: 't1', name: 'Neha Sharma', phone: '+91 98220 11001', role: TeamRole.employee, area: 'Front desk · Nagpur', active: true, open: 12),
        TeamMember(id: 't2', name: 'Vikas Jain', phone: '+91 98220 11002', role: TeamRole.employee, area: 'Bench repair', active: true, open: 7),
        TeamMember(id: 't3', name: 'Kartik Rao', phone: '+91 98220 11003', role: TeamRole.engineer, area: 'Zone 3 · 440012', active: true, open: 4),
        TeamMember(id: 't4', name: 'Imran Sheikh', phone: '+91 98220 11004', role: TeamRole.engineer, area: 'Zone 1 · 440002', active: false, open: 0),
      ];

  static List<Firm> firms() => [
        Firm(id: 'f1', name: 'Zoel India', city: 'Nagpur', admin: 'Ansh Gupta', tier: FirmTier.advanced, expiry: '30 Sep 2026', used: 168, status: FirmStatus.active),
        Firm(id: 'f2', name: 'Piyush Enterprises', city: 'Indore', admin: 'Piyush Mehta', tier: FirmTier.basic, expiry: '12 Sep 2026', used: 44, status: FirmStatus.grace),
        Firm(id: 'f3', name: 'Trusir Systems', city: 'Pune', admin: 'Sneha Kulkarni', tier: FirmTier.advanced, expiry: '04 Jan 2027', used: 91, status: FirmStatus.active),
      ];

  static List<Inquiry> inquiries() => [
        Inquiry(id: 'i1', firm: 'Shakti Security', name: 'Rohit Bhosale', email: 'rohit@shaktisec.in', phone: '+91 90280 44551', city: 'Aurangabad', status: InquiryStatus.pending, at: '03 Sep 2026', tier: FirmTier.basic),
        Inquiry(id: 'i2', firm: 'Metro Vision', name: 'Farhan Qureshi', email: 'farhan@metrovision.in', phone: '+91 93710 22884', city: 'Hyderabad', status: InquiryStatus.contacted, at: '31 Aug 2026', tier: FirmTier.advanced),
        Inquiry(id: 'i3', firm: 'Ganesh Traders', name: 'Ganesh Patil', email: 'gp@ganeshtraders.in', phone: '+91 99604 88123', city: 'Nashik', status: InquiryStatus.pending, at: '04 Sep 2026', tier: FirmTier.basic),
      ];

  static List<Payment> payments() => [
        Payment(id: 'p1', firm: 'Zoel India', desc: 'Advanced plan · annual', amount: 42000, mode: 'Bank transfer', at: '01 Oct 2025', status: PaymentStatus.paid),
        Payment(id: 'p2', firm: 'Piyush Enterprises', desc: 'Basic plan · quarterly', amount: 6000, mode: 'UPI', at: '12 Jun 2026', status: PaymentStatus.paid),
        Payment(id: 'p3', firm: 'Trusir Systems', desc: 'Advanced plan · annual', amount: 42000, mode: 'Cheque', at: '04 Jan 2026', status: PaymentStatus.pending),
      ];

  static List<PreRma> prerma() => [
        PreRma(id: 'pr1', code: 'PRE-8841', product: 'Hikvision DS-2CD1043G0', sn: 'C1148829375', prob: 'Night vision flickering', status: PreRmaStatus.approved, rma: '2026-ZOL4471', at: '02 Sep 2026'),
        PreRma(id: 'pr2', code: 'PRE-8850', product: 'CP Plus Bullet Camera', sn: 'CP8811100', prob: 'No power', status: PreRmaStatus.pending, rma: null, at: '04 Sep 2026'),
      ];

  static List<Contact> contacts() => [
        Contact(id: 'k1', name: 'Rahul Verma', type: RmaOwnerType.customer, phone: '+91 98765 43210', city: 'Indore'),
        Contact(id: 'k2', name: 'Ambika Traders', type: RmaOwnerType.dealer, phone: '+91 93000 21188', city: 'Bhopal'),
        Contact(id: 'k3', name: 'Shree Electronics', type: RmaOwnerType.dealer, phone: '+91 90909 11223', city: 'Nagpur'),
        Contact(id: 'k4', name: 'Mohit Kale', type: RmaOwnerType.customer, phone: '+91 88991 77220', city: 'Nagpur'),
      ];

  static List<CatalogItem> catalog() => [
        CatalogItem(name: 'Hikvision DS-2CD1043G0', model: 'DS-2CD1043G0-I', brand: 'Hikvision'),
        CatalogItem(name: 'Hikvision NVR 8Ch', model: 'DS-7108NI-Q1/8P', brand: 'Hikvision'),
        CatalogItem(name: 'Dahua IPC-HFW2431S', model: 'IPC-HFW2431S-S-S2', brand: 'Dahua'),
        CatalogItem(name: 'CP Plus 4Ch DVR', model: 'CP-UVR-0401E1-HC', brand: 'CP Plus'),
      ];

  static const serviceCentres = ['HikCare Nagpur', 'Dahua Care Pune', 'CP Plus Indore'];
}
