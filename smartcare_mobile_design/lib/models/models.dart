import 'enums.dart';

class TimelineEntry {
  TimelineEntry({required this.status, required this.at, required this.by, required this.note});
  final RmaStatus status;
  final String at;
  final String by;
  final String note;
}

class Unit {
  Unit({
    required this.sn,
    required this.prob,
    required this.warr,
    required this.charge,
    required this.status,
  });
  final String sn;
  final String prob;
  final bool warr;
  final num charge;
  RmaStatus status;
}

class Product {
  Product({required this.name, required this.model, required this.brand, required this.items});
  final String name;
  final String model;
  final String brand; // Hikvision | Dahua | CP Plus
  final List<Unit> items;
}

enum RmaOwnerType { customer, dealer }

class Rma {
  Rma({
    required this.id,
    required this.rma,
    required this.who,
    required this.type,
    required this.phone,
    required this.addr,
    required this.created,
    required this.bill,
    required this.charge,
    required this.employee,
    required this.centre,
    required this.mine,
    required this.products,
    required this.timeline,
  });

  final String id;
  final String rma;
  final String who;
  final RmaOwnerType type;
  final String phone;
  final String addr;
  final String created;
  final String bill;
  final num charge;
  final String employee;
  String centre;
  final bool mine;
  final List<Product> products;
  final List<TimelineEntry> timeline;

  List<Unit> get allUnits => products.expand((p) => p.items).toList();

  /// The RMA's overall status is always the *earliest* (lowest flow index)
  /// status among all of its units.
  RmaStatus get status {
    final units = allUnits;
    if (units.isEmpty) return RmaStatus.inForService;
    return units.map((u) => u.status).reduce((a, b) => a.flowIndex <= b.flowIndex ? a : b);
  }
}

class Job {
  Job({
    required this.id,
    required this.ticket,
    required this.name,
    required this.phone,
    required this.addr,
    required this.problem,
    required this.status,
    required this.priority,
    required this.engineer,
    required this.slot,
    required this.km,
    required this.charge,
    required this.amc,
  });
  final String id;
  final String ticket;
  final String name;
  final String phone;
  final String addr;
  final String problem;
  JobStatus status;
  final JobPriority priority;
  String? engineer;
  final String slot;
  final double km;
  final num charge;
  final bool amc;
}

class StockUnit {
  StockUnit({
    required this.sn,
    required this.name,
    required this.model,
    required this.where,
    required this.rma,
    required this.status,
  });
  final String sn;
  final String name;
  final String model;
  final String where;
  final String rma;
  RmaStatus status;
}

class Challan {
  Challan({
    required this.id,
    required this.no,
    required this.centre,
    required this.dir,
    required this.created,
    required this.status,
    required this.count,
    required this.transport,
    required this.rmas,
  });
  final String id;
  final String no;
  final String centre;
  final ChallanDirection dir;
  final String created;
  ChallanStatus status;
  final int count;
  final String transport;
  final List<String> rmas;
}

class AppAlert {
  AppAlert({
    required this.id,
    required this.title,
    required this.sub,
    required this.read,
    required this.kind,
  });
  final String id;
  final String title;
  final String sub;
  bool read;
  final AlertKind kind;
}

enum TeamRole { employee, engineer }

class TeamMember {
  TeamMember({
    required this.id,
    required this.name,
    required this.phone,
    required this.role,
    required this.area,
    required this.active,
    required this.open,
  });
  final String id;
  final String name;
  final String phone;
  final TeamRole role;
  final String area;
  bool active;
  final int open;
}

class Firm {
  Firm({
    required this.id,
    required this.name,
    required this.city,
    required this.admin,
    required this.tier,
    required this.expiry,
    required this.used,
    required this.status,
  });
  final String id;
  final String name;
  final String city;
  final String admin;
  final FirmTier tier;
  final String expiry;
  int used;
  FirmStatus status;
  int get limit => tier.limit;
}

class Inquiry {
  Inquiry({
    required this.id,
    required this.firm,
    required this.name,
    required this.email,
    required this.phone,
    required this.city,
    required this.status,
    required this.at,
    required this.tier,
  });
  final String id;
  final String firm;
  final String name;
  final String email;
  final String phone;
  final String city;
  InquiryStatus status;
  final String at;
  final FirmTier tier;
}

class Payment {
  Payment({
    required this.id,
    required this.firm,
    required this.desc,
    required this.amount,
    required this.mode,
    required this.at,
    required this.status,
  });
  final String id;
  final String firm;
  final String desc;
  final num amount;
  final String mode;
  final String at;
  final PaymentStatus status;
}

class PreRma {
  PreRma({
    required this.id,
    required this.code,
    required this.product,
    required this.sn,
    required this.prob,
    required this.status,
    required this.rma,
    required this.at,
  });
  final String id;
  final String code;
  final String product;
  final String sn;
  final String prob;
  PreRmaStatus status;
  String? rma;
  final String at;
}

class Contact {
  Contact({required this.id, required this.name, required this.type, required this.phone, required this.city});
  final String id;
  final String name;
  final RmaOwnerType type;
  final String phone;
  final String city;
}

class CatalogItem {
  CatalogItem({required this.name, required this.model, required this.brand});
  final String name;
  final String model;
  final String brand;
}

class SyncQueueItem {
  SyncQueueItem({required this.label, required this.at});
  final String label;
  final DateTime at;
}

class WizardDraftUnit {
  WizardDraftUnit({required this.name, required this.model, this.sn = 'Scan or type', this.prob = '', this.warr = true});
  final String name;
  final String model;
  String sn;
  String prob;
  bool warr;
}
