// lib/permissions.ts
// Module keys a firm admin can grant/restrict per employee — one per employee-dashboard
// tab, plus 'installation' (added ahead of that module shipping). Not used for
// 'firmAdmin' (always full access) or most of 'engineer' (role-based already);
// the one exception is 'on-site-create', a separate elevation flag for engineers.

export interface EmployeeModulePermission {
    key: string;
    label: string;
}

export const EMPLOYEE_MODULE_PERMISSIONS: EmployeeModulePermission[] = [
    { key: "service-requests", label: "Service Requests" },
    { key: "on-site", label: "On-Site Service" },
    { key: "installation", label: "Installation" },
    { key: "contacts", label: "Contacts" },
    { key: "products", label: "Products" },
    { key: "companies", label: "Companies" },
    { key: "stock", label: "Stock" },
    { key: "tally-billing", label: "Tally Billing" },
    { key: "transport-challans", label: "Transport Challans" },
    { key: "brand-warranty", label: "Brand Warranty" },
];

export const ALL_EMPLOYEE_PERMISSION_KEYS: string[] = EMPLOYEE_MODULE_PERMISSIONS.map((p) => p.key);

/** true when a user with the given permissions list can see/use `key`. `undefined`
 * permissions means legacy full access — always true. */
export function hasModuleAccess(permissions: string[] | undefined, key: string): boolean {
    return !permissions || permissions.includes(key);
}
