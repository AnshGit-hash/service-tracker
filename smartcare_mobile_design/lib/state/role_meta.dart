import '../models/enums.dart';

class RoleMeta {
  const RoleMeta({required this.identifier, required this.name, required this.sub, required this.email, required this.orgLine});
  final String identifier;
  final String name;
  final String sub;
  final String email;
  final String orgLine;

  String get initials {
    final parts = name.trim().split(RegExp(r'\s+'));
    if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
    return (parts.first.substring(0, 1) + parts.last.substring(0, 1)).toUpperCase();
  }
}

const Map<AppRole, RoleMeta> kRoleMeta = {
  AppRole.customer: RoleMeta(
    identifier: 'rahul.verma@gmail.com',
    name: 'Rahul Verma',
    sub: 'Customer · Indore',
    email: 'rahul.verma@gmail.com',
    orgLine: 'Zoel India · your service history',
  ),
  AppRole.employee: RoleMeta(
    identifier: 'neha@zoelindia.in',
    name: 'Neha Sharma',
    sub: 'Employee · Zoel India',
    email: 'neha@zoelindia.in',
    orgLine: 'Zoel India front desk',
  ),
  AppRole.engineer: RoleMeta(
    identifier: 'kartik@zoelindia.in',
    name: 'Kartik Rao',
    sub: 'Field engineer · Zone 3',
    email: 'kartik@zoelindia.in',
    orgLine: 'Zoel India · Zone 3',
  ),
  AppRole.serviceCenter: RoleMeta(
    identifier: 'ops@hikcare.in',
    name: 'HikCare Nagpur',
    sub: 'Service centre partner',
    email: 'ops@hikcare.in',
    orgLine: 'Authorized Hikvision service centre',
  ),
  AppRole.firmAdmin: RoleMeta(
    identifier: 'ansh@zoelindia.in',
    name: 'Ansh Gupta',
    sub: 'Firm admin · Zoel India',
    email: 'ansh@zoelindia.in',
    orgLine: 'Zoel India',
  ),
  AppRole.masterAdmin: RoleMeta(
    identifier: 'ops@smarttcare.com',
    name: 'SmartCare Ops',
    sub: 'Master admin',
    email: 'ops@smarttcare.com',
    orgLine: 'SmartCare',
  ),
};

const kDemoPassword = 'demo1234';
