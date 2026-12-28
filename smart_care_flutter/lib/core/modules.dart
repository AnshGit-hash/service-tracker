/// The switchable feature modules, hand-copied from the server registry
/// (`lib/modules/registry.ts`, ARCHITECTURE P2.1.2). A QA contract test fails
/// when this list and the registry differ, so change both together.
///
/// Wording here is firm-facing and neutral: no plan, price or purchase words
/// (App Store guideline 3.1.1).
library;

/// Registry keys of the 21 switchable modules, in registry order.
const List<String> kModuleKeys = [
  'service-requests',
  'customer-portal',
  'public-tracking',
  'on-site',
  'engineers',
  'branches',
  'products',
  'companies',
  'stock',
  'installation',
  'service-centers',
  'transport-challans',
  'reports',
  'tally-billing',
  'contacts',
  'deleted-logs',
  'whatsapp-notifications',
  'serial-anchors',
  'mobile-app',
  'employees',
  'brand-warranty',
];

/// Off until the server says they are on (`optIn` in lib/modules/registry.ts).
const Set<String> kOptInModules = {'brand-warranty'};

/// Resource limits the server can set per firm (`LimitKey`).
const List<String> kLimitKeys = [
  'employees',
  'engineers',
  'monthlyServiceRequests',
  'products',
  'storageGb',
  'branches',
];

/// Modules an employee can be granted individually. These ten keys are also
/// the employee permission keys in `lib/permissions.ts`
/// (EMPLOYEE_MODULE_PERMISSIONS), and each permission key equals its module key.
/// Order and labels are the permission picker's.
const List<(String key, String label)> kEmployeePermissionModules = [
  ('service-requests', 'Service Requests'),
  ('on-site', 'On-Site Service'),
  ('installation', 'Installation'),
  ('contacts', 'Contacts'),
  ('products', 'Products'),
  ('companies', 'Companies'),
  ('stock', 'Stock'),
  ('tally-billing', 'Tally Billing'),
  ('transport-challans', 'Transport Challans'),
  ('brand-warranty', 'Brand Warranty'),
];

/// Just the keys of [kEmployeePermissionModules].
final List<String> kEmployeePermissionKeys = List.unmodifiable([for (final m in kEmployeePermissionModules) m.$1]);

/// Founder-facing module names (PRD 5.2), for neutral notices such as the
/// "not available" page. Never shown with plan or price wording.
const Map<String, String> kModuleNames = {
  'service-requests': 'Service Requests (RMA)',
  'customer-portal': 'Customer Portal',
  'public-tracking': 'Public Tracking and Inquiry Pages',
  'on-site': 'On-Site Service',
  'engineers': 'Engineers',
  'branches': 'Branches and Transfers',
  'products': 'Products',
  'companies': 'Companies',
  'stock': 'Stock',
  'installation': 'Installation',
  'service-centers': 'Service Centers',
  'transport-challans': 'Transport Challans',
  'reports': 'Collections and Reports',
  'tally-billing': 'Tally Billing',
  'contacts': 'Contacts',
  'deleted-logs': 'Deletion Log',
  'whatsapp-notifications': 'WhatsApp Notifications',
  'serial-anchors': 'Serial Purchase-Date Tracking',
  'mobile-app': 'Mobile App Access',
  'employees': 'Employees',
  'brand-warranty': 'Brand Warranty',
};

/// Modules with no employee permission key that stay admin-only, exactly as
/// the server's role-gated routes (ARCHITECTURE P2.4): employees never get them.
const Set<String> kAdminOnlyModules = {'reports', 'deleted-logs', 'employees'};

/// True when [key] is one of the registry's module keys. Unknown keys (from a
/// newer server) are ignored by the entitlement parser.
bool isKnownModule(String key) => kModuleKeys.contains(key);

/// The employee permission key that guards module [key], or null when the
/// module has none (see [kEmployeePermissionModules]).
String? permissionKeyFor(String key) => kEmployeePermissionKeys.contains(key) ? key : null;

/// A human-readable module name; falls back to the key for unknown modules.
String moduleName(String key) => kModuleNames[key] ?? key;
