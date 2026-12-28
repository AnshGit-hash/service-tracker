// components/entitlements/surfaces.ts
//
// Maps every dashboard tab / sub-tab to the module that governs it, and computes which ones a
// user may see. T-131/T-132 filter each TabsTrigger/TabsContent pair through these functions.
// Off modules are HIDDEN, not greyed (DESIGN principle 1).
//
// With Legacy entitlements (everything on) the result equals today's tab lists for every
// role: proven by tests/lic/unit/web-visible-tabs.test.ts, which extracts today's lists from
// the dashboard sources.

import { canUse, isModuleOn, type AccessUser } from "./access";
import type { ModuleKey } from "./module-keys";
import type { Edition, Entitlements } from "./types";

export type TabRole =
  | "masterAdmin" | "firmAdmin" | "employee" | "branchManager" | "service-center" | "engineer" | "customer";

export interface TabSurface {
  /** The TabsTrigger/TabsContent `value` used by the dashboard today. */
  value: string;
  label: string;
  /** Governing module. null = not switchable (core / platform / SaaS-only). */
  module: ModuleKey | null;
  /** Only shown in these editions (default: both). */
  editions?: Edition[];
}

const T = (value: string, label: string, module: ModuleKey | null, editions?: Edition[]): TabSurface =>
  ({ value, label, module, ...(editions ? { editions } : {}) });

/** Top-level tabs, in today's display order. */
export const DASHBOARD_TABS: Record<TabRole, TabSurface[]> = {
  firmAdmin: [
    T("requests", "Service Requests", "service-requests"),
    T("on-site", "On-Site Service", "on-site"),
    T("installation", "Installation", "installation"),
    T("stock", "Stock", "stock"),
    T("transport-challans", "Transport Challans", "transport-challans"),
    // "Billing & History" is the firm's subscription payment history: SaaS plan view, not a module.
    // Before Billing: a firm that has only this module opens on it.
    T("brand-warranty", "Brand Warranty", "brand-warranty"),
    T("billing", "Billing & History", null, ["saas"]),
    T("collections", "Collections", "reports"),
    T("employees", "Employees", "employees"),
    T("contacts", "Contacts", "contacts"),
    T("products", "Products", "products"),
    T("companies", "Companies", "companies"),
    T("tally-billing", "Tally Billing", "tally-billing"),
    T("deletion-log", "Deletion Log", "deleted-logs"),
  ],
  employee: [
    T("requests", "Service Requests", "service-requests"),
    T("on-site", "On-Site Service", "on-site"),
    T("installation", "Installation", "installation"),
    T("contacts", "Contacts", "contacts"),
    T("products", "Products", "products"),
    T("companies", "Companies", "companies"),
    T("stock", "Stock", "stock"),
    T("tally-billing", "Tally Billing", "tally-billing"),
    T("transport-challans", "Transport Challans", "transport-challans"),
    T("brand-warranty", "Brand Warranty", "brand-warranty"),
  ],
  // Branch manager: whole role needs M6 to sign in (loginRoles). Tabs follow on-site/engineers/stock.
  branchManager: [
    T("tickets", "Tickets", "on-site"),
    T("schedule", "Today's Schedule", "on-site"),
    T("engineers", "Engineers", "engineers"),
    T("stock", "Stock", "branches"),
    T("transfers", "Transfers", "branches"),
  ],
  // Service-center accounts are free tenants (no plan): never gated by a firm's modules.
  "service-center": [
    T("accept", "Accept Product", null),
    T("accepted", "Accepted Products", null),
    T("challans", "Challans Received", null),
  ],
  // Platform (SaaS operator) screens: never gated.
  masterAdmin: [
    T("pending-signups", "Pending Sign-ups", null),
    T("inquiries", "Inquiries", null),
    T("firms", "Firms", null),
    // LIC tabs (rendered by components/master-admin/tab-triggers.tsx).
    T("plans", "Plans", null),
    T("limit-alerts", "Limit alerts", null),
    T("audit", "Audit log", null),
    T("service-centers", "Service Centers", null),
    T("firmAdmins", "Firm Admins", null),
    T("customers", "Customers", null),
    T("whatsapp", "WhatsApp", null),
  ],
  // Single-screen dashboards today (no tab strip).
  engineer: [],
  customer: [],
};

/** Sub-tab groups, keyed by `<parent tab>` (the On-Site Service panel in both admin dashboards). */
export const DASHBOARD_SUBTABS: Partial<Record<TabRole, Record<string, TabSurface[]>>> = {
  firmAdmin: {
    "on-site": [
      T("active-tasks", "Active Tasks", "on-site"),
      T("schedule", "Today's Schedule", "on-site"),
      T("engineers", "Manage Engineers", "engineers"),
      T("centers", "Service Centers", "branches"),
      T("transfers", "Transfers", "branches"),
    ],
  },
  employee: {
    "on-site": [
      T("active-tasks", "Active Tasks", "on-site"),
      T("schedule", "Today's Schedule", "on-site"),
      T("centers", "Service Centers", "branches"),
      T("transfers", "Transfers", "branches"),
    ],
  },
};

/** 'owner' (single-firm, R2) uses the firm-admin UI. Unknown roles have no tabs. */
export function tabRole(role: string | undefined | null): TabRole | null {
  if (role === "owner") return "firmAdmin";
  return role && role in DASHBOARD_TABS ? (role as TabRole) : null;
}

function visibleSurfaces(
  surfaces: TabSurface[] | undefined,
  role: string,
  permissions: string[] | undefined,
  ent: Entitlements,
): TabSurface[] {
  if (!surfaces) return [];
  const user: AccessUser = { role: role === "owner" ? "firmAdmin" : role, permissions };
  return surfaces.filter(
    (s) => (!s.editions || s.editions.includes(ent.edition)) && (s.module === null || canUse(user, ent, s.module)),
  );
}

/** Tab `value`s a user may see, in display order. */
export function visibleTabs(role: string, permissions: string[] | undefined, ent: Entitlements): string[] {
  const r = tabRole(role);
  return r ? visibleSurfaces(DASHBOARD_TABS[r], role, permissions, ent).map((s) => s.value) : [];
}

/** Sub-tab `value`s under `parentTab` (e.g. 'on-site'). */
export function visibleSubTabs(
  role: string, parentTab: string, permissions: string[] | undefined, ent: Entitlements,
): string[] {
  const r = tabRole(role);
  const group = r ? DASHBOARD_SUBTABS[r]?.[parentTab] : undefined;
  return visibleSurfaces(group, role, permissions, ent).map((s) => s.value);
}

/** Module that governs a tab (null = not switchable or unknown tab). */
export function moduleForTab(role: string, tab: string): ModuleKey | null {
  const r = tabRole(role);
  return (r && DASHBOARD_TABS[r].find((s) => s.value === tab)?.module) || null;
}

/** First visible tab: the landing tab, and the "Go to ..." target of the Not-included page. */
export function firstVisibleTab(role: string, permissions: string[] | undefined, ent: Entitlements): TabSurface | null {
  const r = tabRole(role);
  if (!r) return null;
  return visibleSurfaces(DASHBOARD_TABS[r], role, permissions, ent)[0] ?? null;
}

/**
 * Where `?tab=<tab>` should go. Returns null when allowed (or not a governed tab),
 * otherwise the /not-included URL for the off module (T-131 uses this for deep links).
 */
export function notIncludedHrefForTab(
  role: string, tab: string, permissions: string[] | undefined, ent: Entitlements,
): string | null {
  const m = moduleForTab(role, tab);
  if (!m) return null;
  // Only a switched-off module is "not included". A module that is on but not granted to this
  // employee is an ordinary permission matter and keeps today's behaviour.
  const governed = !!tabRole(role) && role !== "masterAdmin" && role !== "customer" && role !== "service-center";
  return governed && !isModuleOn(ent, m) ? `/not-included?module=${encodeURIComponent(m)}` : null;
}

/** Sub-tabs of the Stock screen (components/stock-view.tsx). All belong to the Stock module. */
export const STOCK_SUBTABS: TabSurface[] = [
  T("inStock", "In Stock", "stock"),
  T("sentForService", "Sent for Service", "stock"),
  T("replacementStock", "Replacement Stock", "stock"),
];

export function visibleStockSubTabs(role: string, permissions: string[] | undefined, ent: Entitlements): string[] {
  return visibleSurfaces(STOCK_SUBTABS, role, permissions, ent).map((s) => s.value);
}
