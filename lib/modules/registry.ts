// lib/modules/registry.ts
// Single source of truth for the switchable feature modules, their dependencies, the plan limits and
// the always-on / platform / single-firm areas (docs/ARCHITECTURE.md P2.1). Pure data and types: no
// database access, safe to import from the API, the services and React.

export type Edition = "saas" | "single-firm";

export type Role =
    | "masterAdmin"
    | "owner"
    | "firmAdmin"
    | "employee"
    | "customer"
    | "service-center"
    | "engineer"
    | "branchManager";

export type ModuleKey =
    | "service-requests"
    | "customer-portal"
    | "public-tracking"
    | "on-site"
    | "engineers"
    | "branches"
    | "products"
    | "companies"
    | "stock"
    | "installation"
    | "service-centers"
    | "transport-challans"
    | "reports"
    | "tally-billing"
    | "contacts"
    | "deleted-logs"
    | "whatsapp-notifications"
    | "serial-anchors"
    | "mobile-app"
    | "employees"
    | "brand-warranty";

export type LimitKey = "employees" | "engineers" | "monthlyServiceRequests" | "products" | "storageGb" | "branches";

/** A hard dependency: one module, or "at least one of these". */
export type Requirement = ModuleKey | { anyOf: ModuleKey[] };

export interface ModuleDef {
    key: ModuleKey;
    /** 'M1'..'M22' (PRD section 5.2), the Founder-facing numbering. M13 is not a module. */
    prdCode: string;
    name: string;
    /** One line for the switch list. */
    description: string;
    /** Technical areas from docs/MODULES.md (documentation and route table). */
    areas: string[];
    /** Hard dependencies, validated on every save. */
    requires: Requirement[];
    /** Employee permission key from lib/permissions.ts, if the module has one. */
    permissionKey?: string;
    /** Only a firm admin / owner may use it (no employee permission exists, the routes are admin-only). */
    adminOnly?: boolean;
    /** Roles that cannot sign in when this module is off. */
    loginRoles?: Role[];
    /** "Setup needed" when the integration is not configured (single-firm). */
    integration?: "whatsapp" | "tally-db";
    editions: Edition[];
    /**
     * Off until it is switched on for the firm (or its plan). Every other module counts as on when a Legacy firm or an older
     * record does not mention it; a module added for new customers must not appear in the firms that are already there.
     */
    optIn?: boolean;
}

export interface LimitDef {
    key: LimitKey;
    label: string;
    unit: string;
    period: "none" | "month";
    /** What is counted (documentation, shown to the Founder). */
    counts: string;
}

/** Roles that belong to one firm and are subject to the firm's modules, limits and lifecycle. */
export const FIRM_BOUND_ROLES: readonly Role[] = ["owner", "firmAdmin", "employee", "engineer", "branchManager"];

const BOTH: Edition[] = ["saas", "single-firm"];

export const MODULES: Record<ModuleKey, ModuleDef> = {
    "service-requests": {
        key: "service-requests",
        prdCode: "M1",
        name: "Service Requests (RMA)",
        description: "Receive, repair, track and deliver customer service requests with serial numbers and payments",
        areas: ["service-requests", "rma-exports"],
        requires: ["contacts", "products"],
        permissionKey: "service-requests",
        editions: BOTH,
    },
    "customer-portal": {
        key: "customer-portal",
        prdCode: "M2",
        name: "Customer Portal",
        description: "Customers raise pre-service requests and follow their requests online",
        areas: ["customer-portal", "pre-service-requests"],
        requires: ["service-requests"],
        editions: BOTH,
    },
    "public-tracking": {
        key: "public-tracking",
        prdCode: "M3",
        name: "Public Tracking and Inquiry Pages",
        description: "Public page to track a request by its RMA number, and the inquiry form",
        areas: ["public-tracking"],
        requires: ["service-requests"],
        editions: BOTH,
    },
    "on-site": {
        key: "on-site",
        prdCode: "M4",
        name: "On-Site Service",
        description: "On-site tickets with engineer visits, parts, dead-on-arrival units and warranty checks",
        areas: ["on-site", "on-site-parts", "on-site-doa"],
        requires: ["engineers", "contacts", "products"],
        permissionKey: "on-site",
        editions: BOTH,
    },
    engineers: {
        key: "engineers",
        prdCode: "M5",
        name: "Engineers",
        description: "Engineer accounts that are assigned to on-site and installation jobs",
        areas: ["engineers"],
        requires: [{ anyOf: ["on-site", "installation"] }],
        loginRoles: ["engineer"],
        editions: BOTH,
    },
    branches: {
        key: "branches",
        prdCode: "M6",
        name: "Branches and Transfers",
        description: "Service branches with their own parts and unit stock, and transfers between them",
        areas: ["on-site-branches", "branch-stock", "branch-transfers"],
        requires: ["on-site", "stock"],
        permissionKey: "on-site",
        loginRoles: ["branchManager"],
        editions: BOTH,
    },
    products: {
        key: "products",
        prdCode: "M7",
        name: "Products",
        description: "The product catalogue used on every request, bill and stock entry",
        areas: ["products"],
        requires: ["companies"],
        permissionKey: "products",
        editions: BOTH,
    },
    companies: {
        key: "companies",
        prdCode: "M8",
        name: "Companies",
        description: "Brands and companies whose products are serviced",
        areas: ["companies"],
        requires: [],
        permissionKey: "companies",
        editions: BOTH,
    },
    stock: {
        key: "stock",
        prdCode: "M9",
        name: "Stock",
        description: "Replacement stock and direct stock bills",
        areas: ["stock", "replacement-stock", "direct-stock-bills", "stock-exports"],
        requires: ["products", "contacts"],
        permissionKey: "stock",
        editions: BOTH,
    },
    installation: {
        key: "installation",
        prdCode: "M10",
        name: "Installation",
        description: "Installation jobs assigned to engineers, with items, billing and payment",
        areas: ["installation"],
        requires: ["engineers", "products", "contacts"],
        permissionKey: "installation",
        editions: BOTH,
    },
    "service-centers": {
        key: "service-centers",
        prdCode: "M11",
        name: "Service Centers",
        description: "Send items to external service centers and let them update the status",
        areas: ["service-center-portal", "service-contacts"],
        requires: ["service-requests"],
        editions: BOTH,
    },
    "transport-challans": {
        key: "transport-challans",
        prdCode: "M12",
        name: "Transport Challans",
        description: "Create, send, receive, reverse and print delivery challans to service centers",
        areas: ["transport-challans", "challan-exports"],
        requires: ["service-centers", "stock"],
        permissionKey: "transport-challans",
        editions: BOTH,
    },
    reports: {
        key: "reports",
        prdCode: "M14",
        name: "Collections and Reports",
        description: "Collections report and daily report",
        areas: ["collections-report", "daily-report"],
        requires: ["service-requests"],
        adminOnly: true,
        editions: BOTH,
    },
    "tally-billing": {
        key: "tally-billing",
        prdCode: "M15",
        name: "Tally Billing",
        description: "Billing data read from the firm's Tally database",
        areas: ["tally-billing"],
        requires: [],
        permissionKey: "tally-billing",
        integration: "tally-db",
        editions: BOTH,
    },
    contacts: {
        key: "contacts",
        prdCode: "M16",
        name: "Contacts",
        description: "Customer and party address book",
        areas: ["contacts"],
        requires: [],
        permissionKey: "contacts",
        editions: BOTH,
    },
    "deleted-logs": {
        key: "deleted-logs",
        prdCode: "M17",
        name: "Deletion Log",
        description: "Record of deleted service requests",
        areas: ["deleted-logs"],
        requires: ["service-requests"],
        adminOnly: true,
        editions: BOTH,
    },
    "whatsapp-notifications": {
        key: "whatsapp-notifications",
        prdCode: "M18",
        name: "WhatsApp Notifications",
        description: "WhatsApp messages to customers and engineers from requests, bills and challans",
        areas: ["whatsapp-notifications"],
        requires: [],
        integration: "whatsapp",
        editions: BOTH,
    },
    "serial-anchors": {
        key: "serial-anchors",
        prdCode: "M19",
        name: "Serial Purchase-Date Tracking",
        description: "Keeps one purchase date per serial number across requests, replacements and bills",
        areas: ["serial-anchors"],
        requires: ["products", { anyOf: ["service-requests", "on-site"] }],
        editions: BOTH,
    },
    "mobile-app": {
        key: "mobile-app",
        prdCode: "M20",
        name: "Mobile App Access",
        description: "Firm users can sign in and work from the mobile app",
        areas: ["mobile-app-api"],
        requires: [],
        editions: BOTH,
    },
    employees: {
        key: "employees",
        prdCode: "M21",
        name: "Employees",
        description: "Employee accounts with per-module permissions",
        areas: ["employees"],
        requires: [],
        adminOnly: true,
        loginRoles: ["employee"],
        editions: BOTH,
    },
    "brand-warranty": {
        key: "brand-warranty",
        prdCode: "M22",
        name: "Brand Warranty",
        description: "A brand registers its products and serial numbers, and anyone can check a unit's warranty on the public page",
        areas: ["brand-warranty"],
        requires: [],
        permissionKey: "brand-warranty",
        editions: BOTH,
        optIn: true,
    },
};

export const LIMITS: Record<LimitKey, LimitDef> = {
    employees: {
        key: "employees",
        label: "Employees",
        unit: "employees",
        period: "none",
        counts: "Employee accounts of the firm, any status except rejected",
    },
    engineers: {
        key: "engineers",
        label: "Engineers",
        unit: "engineers",
        period: "none",
        counts: "Engineer accounts of the firm, including branch engineers",
    },
    monthlyServiceRequests: {
        key: "monthlyServiceRequests",
        label: "New service requests per month",
        unit: "requests",
        period: "month",
        counts: "Service requests created in the current calendar month; deleting one does not free a slot",
    },
    products: {
        key: "products",
        label: "Products",
        unit: "products",
        period: "none",
        counts: "Products in the firm's catalogue",
    },
    storageGb: {
        key: "storageGb",
        label: "File storage",
        unit: "GB",
        period: "none",
        counts: "Uploaded files and generated PDFs of the firm",
    },
    branches: {
        key: "branches",
        label: "Branches",
        unit: "branches",
        period: "none",
        counts: "On-site branches of the firm",
    },
};

export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];
/** Modules that are off until switched on, whatever the plan or an older record leaves unsaid. */
export const OPT_IN_MODULES: readonly ModuleKey[] = MODULE_KEYS.filter((key) => MODULES[key].optIn);
export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];

/** Always on in both editions, not switchable. */
export const CORE_AREAS: string[] = [
    "core-auth",
    "core-notifications",
    "core-uploads",
    "users-and-roles",
    "firm-profile-and-settings",
    "plan-and-license-view",
    "plan-history",
    "full-data-export",
    "audit-log",
];

/** SaaS build only (Founder / operator). Includes PRD M13 "Billing and History", which is not a module. */
export const PLATFORM_AREAS: string[] = [
    "subscription-billing",
    "platform-firm-management",
    "platform-signups",
    "public-site",
    "whatsapp-inbox",
    "plan-templates-and-overrides",
    "license-issuer",
    "company-code-directory",
    "revocation-status",
];

/** Single-firm build only. */
export const SINGLE_FIRM_AREAS: string[] = [
    "owner-role",
    "setup-wizard",
    "license-page",
    "integration-settings",
    "recovery-token",
    "firm-inquiries-inbox",
    "firm-whatsapp-inbox",
];

/** Bumped when module or limit keys are added. */
export const REGISTRY_VERSION = 2;

export function isModuleKey(value: unknown): value is ModuleKey {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(MODULES, value);
}

/** What a module is when neither the firm nor its plan says: on for a Legacy plan, off for any other, always off for an opt-in module. */
export function defaultModuleState(key: ModuleKey, legacyPlan: boolean): boolean {
    return legacyPlan && !MODULES[key].optIn;
}

export function isLimitKey(value: unknown): value is LimitKey {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(LIMITS, value);
}
