import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canUse } from "@/components/entitlements/access";
import { limitLevel } from "@/components/entitlements/banners";
import { evaluateGate } from "@/components/entitlements/gate";
import { permissionPickerState } from "@/components/entitlements/permission-picker";
import { API_ERROR_CODES, describeApiError } from "@/components/entitlements/error-codes";
import { LEGACY_ENTITLEMENTS, allModules, normalizeEntitlements } from "@/components/entitlements/legacy";
import { MODULE_KEYS, type ModuleKey } from "@/components/entitlements/module-keys";
import {
  DASHBOARD_TABS, notIncludedHrefForTab, visibleStockSubTabs, visibleSubTabs, visibleTabs,
} from "@/components/entitlements/surfaces";
import type { Entitlements } from "@/components/entitlements/types";
import { ALL_EMPLOYEE_PERMISSION_KEYS } from "@/lib/permissions";

const ROOT = resolve(__dirname, "../../..");
const read = (f: string) => readFileSync(resolve(ROOT, "components/dashboards", f), "utf8");

interface Trigger { value: string; guard?: string }

/** Triggers of the first <TabsList> found at or after `from`, with the `has("x")` / `subHas("x")` guard in front. */
function extractTriggers(src: string, from = 0): Trigger[] {
  const start = src.indexOf("<TabsList", from);
  const end = src.indexOf("</TabsList>", start);
  if (start < 0 || end < 0) return [];
  const block = src.slice(start, end);
  const out: Trigger[] = [];
  const re = /(?:\{(?:has|subHas)\("([^"]+)"\)\s*&&\s*)?<TabsTrigger value="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) out.push({ value: m[2], guard: m[1] });
  return out;
}
const values = (t: Trigger[]) => t.map((x) => x.value);
/** Sub-tab triggers inside the TabsContent value="on-site" of a dashboard. */
function extractOnSiteSubTabs(src: string): Trigger[] {
  const at = src.indexOf('<TabsContent value="on-site"');
  return extractTriggers(src, at);
}

/** Tabs of modules added after LIC: rendered by the dashboards, but visible only once the module is switched on. */
const OPT_IN_TABS = ["brand-warranty"];
const withoutOptIn = (tabs: string[]) => tabs.filter((tab) => !OPT_IN_TABS.includes(tab));

// Snapshots of the tab lists as they were before LIC (the contract of US-009), without "collections",
// which was removed on purpose: payments are shown inside each service request.
const TODAY = {
  firmAdmin: ["requests", "on-site", "installation", "stock", "transport-challans", "billing", "employees", "contacts", "products", "companies", "tally-billing", "deletion-log"],
  employee: ["requests", "on-site", "installation", "contacts", "products", "companies", "stock", "tally-billing", "transport-challans"],
  branchManager: ["tickets", "schedule", "engineers", "stock", "transfers"],
  "service-center": ["accept", "accepted", "challans"],
  masterAdmin: ["pending-signups", "inquiries", "firms", "plans", "limit-alerts", "audit", "service-centers", "firmAdmins", "customers", "whatsapp"],
  firmOnSite: ["active-tasks", "schedule", "engineers", "centers", "transfers"],
  employeeOnSite: ["active-tasks", "schedule", "centers", "transfers"],
  stock: ["inStock", "sentForService", "replacementStock"],
};
/** Employee tab -> permission key it needed before LIC (lib/permissions.ts keys). */
const EMPLOYEE_TAB_PERMISSION: Record<string, string> = {
  requests: "service-requests", "on-site": "on-site", installation: "installation", contacts: "contacts", products: "products",
  companies: "companies", stock: "stock", "tally-billing": "tally-billing", "transport-challans": "transport-challans",
};

const firm = read("firm-admin-dashboard.tsx");
const employee = read("employee-dashboard.tsx");
const branch = read("branch-dashboard.tsx");
const serviceCenter = read("service-center-dashboard.tsx");
const master = read("master-admin-dashboard.tsx");
/** Master-admin tabs = the dashboard's own triggers with <LicTabTriggers /> expanded to the triggers in tab-triggers.tsx. */
const licTabValues = [...readFileSync(resolve(ROOT, "components/master-admin/tab-triggers.tsx"), "utf8").matchAll(/<TabsTrigger value="([^"]+)"/g)].map((m) => m[1]);
function masterTabValues(): string[] {
  const start = master.indexOf("<TabsList");
  const block = master.slice(start, master.indexOf("</TabsList>", start));
  const out: string[] = [];
  for (const m of block.matchAll(/<TabsTrigger value="([^"]+)"|<LicTabTriggers/g)) {
    if (m[1]) out.push(m[1]); else out.push(...licTabValues);
  }
  return out;
}
const stockSrc = readFileSync(resolve(ROOT, "components/stock-view.tsx"), "utf8");

const withModules = (off: ModuleKey[], extra: Partial<Entitlements> = {}): Entitlements => {
  const modules = allModules(true);
  for (const k of off) modules[k] = false;
  return { ...LEGACY_ENTITLEMENTS, modules, ...extra };
};

describe("visibleTabs with Legacy entitlements equals today's tab lists (US-009)", () => {
  it("firmAdmin (and owner)", () => {
    expect(visibleTabs("firmAdmin", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.firmAdmin);
    expect(visibleTabs("owner", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.firmAdmin);
  });
  it("employee with legacy full access (permissions undefined)", () => {
    expect(visibleTabs("employee", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.employee);
  });
  it("employee with every explicit permission subset shape", () => {
    const cases: (string[] | undefined)[] = [
      undefined, [], ALL_EMPLOYEE_PERMISSION_KEYS, ...ALL_EMPLOYEE_PERMISSION_KEYS.map((k) => [k]),
      ["contacts", "products", "stock"],
    ];
    for (const perms of cases) {
      const expected = TODAY.employee.filter((t) => !perms || perms.includes(EMPLOYEE_TAB_PERMISSION[t]));
      expect(visibleTabs("employee", perms, LEGACY_ENTITLEMENTS), JSON.stringify(perms)).toEqual(expected);
    }
  });
  it("branchManager, service-center, masterAdmin", () => {
    expect(visibleTabs("branchManager", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.branchManager);
    expect(visibleTabs("service-center", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY["service-center"]);
    expect(visibleTabs("masterAdmin", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.masterAdmin);
  });
  it("engineer and customer dashboards have no tab strip", () => {
    expect(read("engineer-dashboard.tsx")).not.toContain("<TabsTrigger");
    expect(read("customer-dashboard.tsx")).not.toContain("<TabsTrigger");
    expect(visibleTabs("engineer", undefined, LEGACY_ENTITLEMENTS)).toEqual([]);
    expect(visibleTabs("customer", undefined, LEGACY_ENTITLEMENTS)).toEqual([]);
  });
  it("on-site and stock sub-tabs", () => {
    expect(visibleSubTabs("firmAdmin", "on-site", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.firmOnSite);
    expect(visibleSubTabs("employee", "on-site", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.employeeOnSite);
    expect(visibleStockSubTabs("firmAdmin", undefined, LEGACY_ENTITLEMENTS)).toEqual(TODAY.stock);
  });
  it("surfaces.ts matches the snapshot", () => {
    for (const role of ["firmAdmin", "employee", "branchManager", "service-center", "masterAdmin"] as const) {
      expect(withoutOptIn(DASHBOARD_TABS[role].map((t) => t.value))).toEqual(TODAY[role]);
    }
  });
});

describe("the dashboards still render every tab, each one filtered through surfaces", () => {
  it("firm-admin and employee: every trigger exists in today's order and is guarded by has(<same value>)", () => {
    for (const [src, today] of [[firm, TODAY.firmAdmin], [employee, TODAY.employee]] as const) {
      const t = extractTriggers(src);
      expect(withoutOptIn(values(t))).toEqual(today);
      expect(values(t)).toEqual(DASHBOARD_TABS[src === firm ? "firmAdmin" : "employee"].map((tab) => tab.value));
      expect(t.every((x) => x.guard === x.value)).toBe(true);
    }
  });
  it("on-site sub-tabs are guarded by subHas(<same value>)", () => {
    for (const [src, today] of [[firm, TODAY.firmOnSite], [employee, TODAY.employeeOnSite]] as const) {
      const t = extractOnSiteSubTabs(src);
      expect(values(t)).toEqual(today);
      expect(t.every((x) => x.guard === x.value)).toBe(true);
    }
  });
  it("branch, service-center, master-admin and stock triggers are unchanged", () => {
    expect(values(extractTriggers(branch))).toEqual(TODAY.branchManager);
    expect(values(extractTriggers(serviceCenter))).toEqual(TODAY["service-center"]);
    // "licenses" is the SaaS-only issuer trigger (T-192), behind isSaas() in the dashboard. It is not a surfaces.ts tab.
    expect(masterTabValues()).toEqual(TODAY.masterAdmin.flatMap((v) => (v === "service-centers" ? ["licenses", v] : [v])));
    expect(master).toMatch(/isSaas\(\) && <TabsTrigger value="licenses"/);
    expect(licTabValues).toEqual(["plans", "limit-alerts", "audit"]);
    const stockValues = [...stockSrc.matchAll(/<TabsTrigger\s+value="([^"]+)"/g)].map((m) => m[1]);
    expect(stockValues).toEqual(TODAY.stock);
  });
  it("the hard-coded plan caps are gone from both dashboards", () => {
    for (const src of [firm, employee]) {
      expect(src).not.toMatch(/subscriptionTier === 'basic' \? (2|100)/);
      expect(src).not.toMatch(/'basic' \? 100 : 200/);
    }
  });
});

describe("a missing or older-server payload behaves like Legacy", () => {
  it.each([undefined, null, "x", 5])("normalizeEntitlements(%j) is Legacy", (raw) => {
    expect(normalizeEntitlements(raw)).toBe(LEGACY_ENTITLEMENTS);
  });
  it("branding-only payloads (customer / service center) keep every module on, except an opt-in one", () => {
    const e = normalizeEntitlements({ edition: "saas", branding: { firmName: "X", logoUrl: null, poweredBy: true } });
    expect(MODULE_KEYS.filter((k) => !e.modules[k])).toEqual(["brand-warranty"]);
    expect(e.access.state).toBe("active");
  });
  it("ignores unknown keys and bad limits", () => {
    const e = normalizeEntitlements({ modules: { stock: false, "future-thing": false }, limits: { employees: 2, products: -1, bogus: 3 } });
    expect(e.modules.stock).toBe(false);
    expect(e.limits.employees).toBe(2);
    expect(e.limits.products).toBeNull();
    expect(Object.keys(e.modules)).toHaveLength(MODULE_KEYS.length);
  });
});

describe("modules switched off", () => {
  it("hides the matching firm-admin tabs and keeps the rest in order", () => {
    const ent = withModules(["transport-challans", "tally-billing"]);
    const tabs = visibleTabs("firmAdmin", undefined, ent);
    expect(tabs).not.toContain("transport-challans");
    expect(tabs).not.toContain("tally-billing");
    expect(tabs).toEqual(TODAY.firmAdmin.filter((v) => v !== "transport-challans" && v !== "tally-billing"));
  });
  it("employee needs the module on AND the permission", () => {
    const ent = withModules(["stock"]);
    expect(visibleTabs("employee", ["stock", "contacts"], ent)).toEqual(["contacts"]);
    expect(visibleTabs("employee", ["contacts"], withModules([]))).toEqual(["contacts"]);
  });
  it("on-site sub-tabs follow engineers / branches", () => {
    const ent = withModules(["branches"]);
    expect(visibleSubTabs("firmAdmin", "on-site", undefined, ent)).toEqual(["active-tasks", "schedule", "engineers"]);
    expect(visibleSubTabs("employee", "on-site", undefined, withModules(["on-site"]))).toEqual(["centers", "transfers"]);
  });
  it("platform and cross-firm roles are never gated", () => {
    const ent = withModules([...MODULE_KEYS]);
    expect(visibleTabs("masterAdmin", undefined, ent)).toEqual(TODAY.masterAdmin);
    expect(visibleTabs("service-center", undefined, ent)).toHaveLength(3);
  });
  it("the Billing & History tab is SaaS-only", () => {
    expect(visibleTabs("firmAdmin", undefined, { ...LEGACY_ENTITLEMENTS, edition: "single-firm" })).not.toContain("billing");
  });
  it("deep link to an off module goes to /not-included; permission-only denial does not", () => {
    const ent = withModules(["tally-billing"]);
    expect(notIncludedHrefForTab("firmAdmin", "tally-billing", undefined, ent)).toBe("/not-included?module=tally-billing");
    expect(notIncludedHrefForTab("firmAdmin", "requests", undefined, ent)).toBeNull();
    expect(notIncludedHrefForTab("employee", "stock", ["contacts"], ent)).toBeNull();
    expect(notIncludedHrefForTab("masterAdmin", "firms", undefined, ent)).toBeNull();
  });
  it("canUse: employee-legacy vs explicit, engineer, admin-only modules", () => {
    const ent = withModules(["products"]);
    expect(canUse({ role: "employee" }, ent, "stock")).toBe(true);
    expect(canUse({ role: "employee", permissions: ["contacts"] }, ent, "stock")).toBe(false);
    expect(canUse({ role: "employee" }, ent, "products")).toBe(false);
    expect(canUse({ role: "engineer" }, ent, "on-site")).toBe(true);
    expect(canUse({ role: "firmAdmin" }, ent, "products")).toBe(false);
    expect(canUse({ role: "firmAdmin" }, ent, "reports")).toBe(true);
  });
});

describe("every error code of ARCHITECTURE P2.3.8 maps to a message", () => {
  it("covers all codes with a non-empty message that avoids the forced-sign-out phrase", () => {
    for (const code of API_ERROR_CODES) {
      for (const role of ["firmAdmin", "employee", undefined]) {
        const d = describeApiError({ code, module: "stock", resource: "employees", limit: 2, usage: 2, error: "server text" }, { role });
        expect(d.code).toBe(code);
        expect(d.message.length).toBeGreaterThan(5);
        expect(d.message.toLowerCase()).not.toContain("account is inactive");
      }
    }
  });
  it("firm admins see the stronger FEATURE_DISABLED wording; others the neutral one", () => {
    const body = { code: "FEATURE_DISABLED", module: "transport-challans" };
    expect(describeApiError(body, { role: "firmAdmin" }).message).toBe("Not included in your plan. Contact your provider.");
    expect(describeApiError(body, { role: "firmAdmin", edition: "single-firm" }).message).toBe("Not included in your license. Contact your provider.");
    expect(describeApiError(body, { role: "employee" }).message).toBe("This feature is not available for your organization. Please contact your administrator.");
  });
  it("uses DESIGN copy for limits, read-only and blocked; falls back for unknown codes", () => {
    expect(describeApiError({ code: "LIMIT_REACHED", resource: "employees", limit: 2, usage: 2 }).message)
      .toBe("Your firm has reached its limit of 2 employees. Ask your administrator to contact the provider.");
    expect(describeApiError({ code: "ACCESS_READ_ONLY" }).message).toContain("View only.");
    expect(describeApiError({ code: "ACCESS_BLOCKED" }).message).toBe("Your plan has ended. Please contact your provider.");
    expect(describeApiError({ code: "SOMETHING_NEW", error: "Nope" }).message).toBe("Nope");
    expect(describeApiError(null).message).toMatch(/went wrong/);
  });
});

describe("employee permission picker (T-135) and limit levels", () => {
  it("offers only keys of enabled modules and explains what is hidden", () => {
    const all = permissionPickerState(LEGACY_ENTITLEMENTS);
    expect(all.available.map((p) => p.key)).toEqual(ALL_EMPLOYEE_PERMISSION_KEYS.filter((k) => k !== "brand-warranty"));
    expect(all.note).toBeNull();
    const some = permissionPickerState(withModules(["on-site", "tally-billing"]));
    expect(some.available.map((p) => p.key)).not.toContain("on-site");
    expect(some.available.map((p) => p.key)).not.toContain("tally-billing");
    expect(some.offKeys).toEqual(["on-site", "tally-billing", "brand-warranty"]); // off, but the note does not mention it
    expect(some.note).toBe("Only features in your plan are shown. On-Site Service and Tally Billing are not in your plan, so they cannot be given to anyone.");
  });
  it("limit levels: 80% near, 100% reached, null unlimited, 0 reached", () => {
    expect(limitLevel({ limit: null, used: 999 })).toBe("ok");
    expect(limitLevel({ limit: 10, used: 7 })).toBe("ok");
    expect(limitLevel({ limit: 10, used: 8 })).toBe("near");
    expect(limitLevel({ limit: 10, used: 10 })).toBe("reached");
    expect(limitLevel({ limit: 0, used: 0 })).toBe("reached");
  });
  it("stock sub-tabs follow the stock module", () => {
    expect(visibleStockSubTabs("firmAdmin", undefined, withModules(["stock"]))).toEqual([]);
  });
});

describe("write gating follows the server's enforcement mode and the Founder override (review M1, M3)", () => {
  const base = (over: Partial<Entitlements>): Entitlements => ({
    ...LEGACY_ENTITLEMENTS, limits: { ...LEGACY_ENTITLEMENTS.limits, monthlyServiceRequests: 100, employees: 2 }, ...over,
  });
  it("defaults: modules shadow, limits on, no override, unknown usage", () => {
    const e = normalizeEntitlements({ modules: {} });
    expect(e.enforcement).toEqual({ modules: "shadow", limits: "on" });
    expect(e.masterOverride).toBe(false);
    expect(e.monthlyRequestsUsed).toBeNull();
  });
  it("reads enforcement, masterOverride and usage.monthlyServiceRequests (number or { used })", () => {
    expect(normalizeEntitlements({ modules: {}, enforcement: { modules: "on", limits: "shadow" }, masterOverride: true }).enforcement).toEqual({ modules: "on", limits: "shadow" });
    expect(normalizeEntitlements({ modules: {}, usage: { monthlyServiceRequests: 7 } }).monthlyRequestsUsed).toBe(7);
    expect(normalizeEntitlements({ modules: {}, usage: { monthlyServiceRequests: { used: 9, limit: 100, period: "2026-12" } } }).monthlyRequestsUsed).toBe(9);
    expect(normalizeEntitlements({ modules: {}, usage: { monthlyServiceRequests: "x" } }).monthlyRequestsUsed).toBeNull();
    expect(normalizeEntitlements({ modules: {}, enforcement: { limits: "bogus" } }).enforcement.limits).toBe("on");
  });
  it("read-only and limit disabling apply only with enforcement.limits on and no override", () => {
    const ro = base({ access: { state: "readOnly" } });
    expect(evaluateGate(ro, []).disabled).toBe(true);
    expect(evaluateGate({ ...ro, enforcement: { modules: "shadow", limits: "shadow" } }, []).disabled).toBe(false);
    expect(evaluateGate({ ...ro, enforcement: { modules: "on", limits: "off" } }, []).disabled).toBe(false);
    expect(evaluateGate({ ...ro, masterOverride: true }, []).disabled).toBe(false);
    const full = base({});
    expect(evaluateGate(full, [], "employees", 2).disabled).toBe(true);
    expect(evaluateGate({ ...full, masterOverride: true }, [], "employees", 2).disabled).toBe(false);
    expect(evaluateGate({ ...full, enforcement: { modules: "on", limits: "shadow" } }, [], "employees", 2).disabled).toBe(false);
  });
  it("monthly requests: blocks on the current-period count, never on an unknown one", () => {
    const e = base({});
    expect(evaluateGate(e, [], "monthlyServiceRequests", 100).disabled).toBe(true);
    expect(evaluateGate(e, [], "monthlyServiceRequests", 99).disabled).toBe(false);
    expect(evaluateGate(e, [], "monthlyServiceRequests", undefined).disabled).toBe(false);
  });
  it("hiding off modules does not depend on the enforcement mode", () => {
    const ent = withModules(["stock"], { enforcement: { modules: "shadow", limits: "off" } });
    expect(visibleTabs("firmAdmin", undefined, ent)).not.toContain("stock");
  });
  it("the employee dashboard no longer reads firms.monthlyRequestCount", () => {
    expect(employee).not.toContain("monthlyRequestCount");
    expect(employee).toContain("useMonthlyRequestsUsed");
    expect(firm).not.toMatch(/gate\("monthlyServiceRequests",[^)]*monthlyRequestCount/);
  });
});
