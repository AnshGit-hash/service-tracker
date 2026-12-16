// tests/lic/unit/master-admin-fixtures.ts
// TEST SUPPORT ONLY (never imported by app code): an in-memory stand-in for the API.md L2 endpoints, compared with the
// real backend by master-admin-contract.test.ts. Behaves like the server: dependency 422s, version 409s,
// overrides worked out against the template, audit entries per change. Resets on page reload.

import { LIMIT_KEYS, MODULE_KEYS, validateModuleSet } from "@/lib/modules";
import { MasterAdminApiError } from "@/components/master-admin/errors";
import { previewAccess, todayIst, addDaysIso, countOn } from "@/components/master-admin/logic";
import type {
  AuditEntry, AuditQuery, FirmAccess, FirmEntitlements, FirmSummary, LimitAlert, LimitKey, LimitMap, Lifecycle,
  ModuleFlagMap, ModuleKey, PlanImpact, PlanInput, PlanTemplate, PlanUpdateInput, ProviderContact, RenewalInput,
  EntitlementsPatch, UsageRow,
} from "@/components/master-admin/types";

const delay = <T,>(v: T, ms = 120): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(v)), ms));
const flags = (on: ModuleKey[]): ModuleFlagMap => Object.fromEntries(MODULE_KEYS.map((k) => [k, on.includes(k)])) as ModuleFlagMap;
const limits = (o: Partial<LimitMap>): LimitMap => Object.fromEntries(LIMIT_KEYS.map((k) => [k, o[k] ?? null])) as LimitMap;
const LC: Lifecycle = { graceDays: 5, readOnlyDays: 30 };

const BASIC_ON: ModuleKey[] = ["service-requests", "products", "companies", "contacts", "employees", "mobile-app", "public-tracking"];
const PRO_ON: ModuleKey[] = [...BASIC_ON, "customer-portal", "stock", "reports", "whatsapp-notifications", "serial-anchors", "service-centers", "deleted-logs"];

const plans: PlanTemplate[] = [
  { id: "p-legacy-basic", key: "legacy-basic", name: "Legacy (Basic)", description: "Every firm that existed before plans.", system: true, archived: false, version: 1, modules: flags(MODULE_KEYS), limits: limits({ monthlyServiceRequests: 100, employees: 2 }), lifecycle: LC, firmCount: 1, firmsWithOverrides: 0 },
  { id: "p-legacy-adv", key: "legacy-advanced", name: "Legacy (Advanced)", description: "Every firm that existed before plans.", system: true, archived: false, version: 1, modules: flags(MODULE_KEYS), limits: limits({ monthlyServiceRequests: 200 }), lifecycle: LC, firmCount: 1, firmsWithOverrides: 0 },
  { id: "p-basic", key: "basic", name: "Basic", description: "Repairs only.", system: false, archived: false, version: 2, modules: flags(BASIC_ON), limits: limits({ employees: 3, engineers: 0, monthlyServiceRequests: 100, products: 50, storageGb: 5, branches: 0 }), lifecycle: LC, firmCount: 1, firmsWithOverrides: 0 },
  { id: "p-pro", key: "pro", name: "Pro", description: "Repairs, stock and reports.", system: false, archived: false, version: 3, modules: flags(PRO_ON), limits: limits({ employees: 5, engineers: 15, monthlyServiceRequests: 500, products: 500, storageGb: 50, branches: 3 }), lifecycle: LC, firmCount: 3, firmsWithOverrides: 1 },
  { id: "p-ent", key: "enterprise", name: "Enterprise", description: "Everything, no limits.", system: false, archived: false, version: 1, modules: flags(MODULE_KEYS), limits: limits({}), lifecycle: { graceDays: 10, readOnlyDays: 60 }, firmCount: 1, firmsWithOverrides: 0 },
  { id: "p-old", key: "starter-2025", name: "Starter 2025", description: "Old offer.", system: false, archived: true, version: 1, modules: flags(BASIC_ON), limits: limits({ employees: 2 }), lifecycle: LC, firmCount: 0, firmsWithOverrides: 0 },
];

interface FirmRec {
  summary: Omit<FirmSummary, "plan" | "modulesOn" | "modulesTotal" | "overridden" | "access" | "limitAlerts">;
  planKey: string; modules: ModuleFlagMap; limits: LimitMap; lifecycle: Lifecycle;
  expiresOn?: string; version: number; usage: Record<LimitKey, number>;
  legacyUsers: { id: string; name: string; role: string; email: string }[];
}
const today = todayIst();
const mk = (id: string, name: string, planKey: string, expiresOn: string | undefined, usage: Partial<Record<LimitKey, number>>, extra: Partial<FirmRec> = {}): FirmRec => {
  const p = plans.find((x) => x.key === planKey)!;
  return {
    summary: { id, name, email: `office@${id}.example`, phone: "+91 98000 00000", address: "Sample Street, Pune", adminName: `${name.split(" ")[0]} Admin`, type: "firm", employeeCount: usage.employees ?? 0, subscriptionTier: "advanced", subscriptionStatus: "active", subscriptionExpiryDate: expiresOn, accessibleTallyCollections: [] },
    planKey, modules: { ...p.modules }, limits: { ...p.limits }, lifecycle: { ...p.lifecycle }, expiresOn, version: 1,
    usage: Object.fromEntries(LIMIT_KEYS.map((k) => [k, usage[k] ?? 0])) as Record<LimitKey, number>, legacyUsers: [], ...extra,
  };
};
const firms: FirmRec[] = [
  mk("fx-sharma", "Sharma Electronics Pvt Ltd", "pro", addDaysIso(today, 90), { employees: 4, engineers: 6, monthlyServiceRequests: 412, products: 120, storageGb: 12, branches: 1 }, { version: 7 }),
  mk("fx-acme", "Acme Electronics", "pro", addDaysIso(today, -2), { employees: 5, engineers: 2, monthlyServiceRequests: 100, products: 40, storageGb: 3, branches: 0 }),
  mk("fx-lakshmi", "Lakshmi Service Hub", "basic", addDaysIso(today, -12), { employees: 3, monthlyServiceRequests: 99, products: 30, storageGb: 4 }),
  mk("fx-oldtown", "Old Town Repairs", "legacy-basic", addDaysIso(today, -60), { employees: 2, monthlyServiceRequests: 60 }, {
    legacyUsers: [
      { id: "u1", name: "Ravi Kumar", role: "employee", email: "ravi@oldtown.example" },
      { id: "u2", name: "Meena Joshi", role: "employee", email: "meena@oldtown.example" },
      { id: "u3", name: "Sanjay Patil", role: "engineer", email: "sanjay@oldtown.example" },
    ],
  }),
  mk("fx-nova", "Nova Gadgets", "enterprise", undefined, { employees: 22, monthlyServiceRequests: 1800, products: 2300, storageGb: 120, branches: 6 }),
  mk("fx-legacy2", "Metro Appliances", "legacy-advanced", addDaysIso(today, 200), { employees: 9, monthlyServiceRequests: 150 }),
];
firms[0].modules["tally-billing"] = true; firms[0].limits.employees = 10; // overrides on Sharma

const audit: AuditEntry[] = [];
const alerts: LimitAlert[] = [
  { firmId: "fx-acme", firmName: "Acme Electronics", resource: "monthlyServiceRequests", threshold: 100, period: today.slice(0, 7), at: new Date().toISOString(), read: false },
  { firmId: "fx-lakshmi", firmName: "Lakshmi Service Hub", resource: "monthlyServiceRequests", threshold: 80, period: today.slice(0, 7), at: new Date(Date.now() - 864e5).toISOString(), read: false },
  { firmId: "fx-nova", firmName: "Nova Gadgets", resource: "employees", threshold: 80, at: new Date(Date.now() - 5 * 864e5).toISOString(), read: true },
];
let provider: ProviderContact | null = null; // the real GET answers provider: null until the Founder saves one
let seq = 100;
const ME = { id: "fx-ma", name: "Raj (Founder)", role: "masterAdmin" };

/** Entries use the backend's action codes and item conventions (lib/services/entitlementAudit.service.ts, plan.service.ts). */
function log(f: FirmRec | undefined, action: string, item: string, before: unknown, after: unknown, note?: string, internalNote?: string) {
  audit.unshift({ id: String(++seq), at: new Date().toISOString(), actor: ME, firmId: f?.summary.id ?? null, firmName: f?.summary.name ?? null, action, item, before: before ?? null, after: after ?? null, note: note?.trim() || null, internalNote: internalNote?.trim() || null, source: "web" });
}
const seed = (id: string, at: string, action: string, item: string, before: unknown, after: unknown, note: string | null, actor: AuditEntry["actor"] = ME): AuditEntry =>
  ({ id, at, actor, firmId: "fx-sharma", firmName: "Sharma Electronics Pvt Ltd", action, item, before, after, note, internalNote: null, source: "web" });
audit.push(
  seed("3", "2026-12-04T10:42:00Z", "limit.set", "employees", 5, 10, "Asked for 5 more staff"),
  seed("2", "2026-11-19T06:00:00Z", "module.set", "tally-billing", false, true, "Has Tally collection SHARMA-24"),
  seed("1", "2026-03-14T04:35:00Z", "expiry.set", "subscriptionExpiryDate", "2026-03-14", "2027-03-14", "Payment received"),
  { ...seed("0", "2026-01-02T04:10:00Z", "migration.legacy", "plan", null, { template: "legacy-basic" }, null, { id: null, name: "system:migration", role: "system" }) },
);

const rec = (id: string) => {
  const f = firms.find((x) => x.summary.id === id);
  if (!f) throw new MasterAdminApiError(404, undefined, "Firm not found.");
  return f;
};
const plan = (key: string) => plans.find((p) => p.key === key)!;
const sameLc = (a: Lifecycle, b: Lifecycle) => a.graceDays === b.graceDays && a.readOnlyDays === b.readOnlyDays;

function overridesOf(f: FirmRec) {
  const t = plan(f.planKey);
  return {
    modules: MODULE_KEYS.filter((k) => f.modules[k] !== t.modules[k]),
    limits: LIMIT_KEYS.filter((k) => f.limits[k] !== t.limits[k]),
    lifecycle: !sameLc(f.lifecycle, t.lifecycle),
  };
}
const accessOf = (f: FirmRec) => previewAccess(f.expiresOn, f.lifecycle);

function entitlementsOf(f: FirmRec): FirmEntitlements {
  const t = plan(f.planKey);
  const o = overridesOf(f);
  const usage: UsageRow[] = LIMIT_KEYS.map((k) => ({ resource: k, limit: f.limits[k], used: f.usage[k], percent: f.limits[k] === null ? null : f.limits[k] === 0 ? (f.usage[k] ? 100 : 0) : Math.round((f.usage[k] / f.limits[k]!) * 100) }));
  return {
    firmId: f.summary.id,
    plan: { templateId: t.id, templateKey: t.key, name: t.name, templateVersion: t.version },
    modules: { ...f.modules }, limits: { ...f.limits }, lifecycle: { ...f.lifecycle }, overrides: o,
    templateValues: {
      modules: Object.fromEntries(o.modules.map((k) => [k, t.modules[k]])),
      limits: Object.fromEntries(o.limits.map((k) => [k, t.limits[k]])),
      ...(o.lifecycle ? { lifecycle: t.lifecycle } : {}),
    },
    usage, access: accessOf(f), version: f.version,
  };
}

function dependency422(modules: ModuleFlagMap): never {
  const v = validateModuleSet(modules);
  if (v.ok) throw new Error("unreachable");
  throw new MasterAdminApiError(422, "MODULE_DEPENDENCY", "These modules depend on each other.", {
    error: "These modules depend on each other.", code: "MODULE_DEPENDENCY",
    missing: v.missing, // { module, requires: ModuleKey | { anyOf } } exactly as the registry builds it
    dependants: v.dependants, // { module, requiredBy: ModuleKey[] }
  });
}
const assertValid = (m: ModuleFlagMap) => { if (!validateModuleSet(m).ok) dependency422(m); };

function summaryOf(f: FirmRec): FirmSummary {
  const t = plan(f.planKey);
  const o = overridesOf(f);
  const a = accessOf(f);
  return {
    ...f.summary, plan: { templateKey: t.key, name: t.name }, modulesOn: countOn(f.modules), modulesTotal: 20,
    overridden: o.modules.length + o.limits.length > 0 || o.lifecycle, access: a,
    subscriptionExpiryDate: f.expiresOn, subscriptionStatus: a.state === "active" ? "active" : "inactive",
    limitAlerts: alerts.filter((x) => x.firmId === f.summary.id && !x.read).length,
  };
}
const recount = () => plans.forEach((p) => {
  const on = firms.filter((f) => f.planKey === p.key);
  p.firmCount = on.length;
  p.firmsWithOverrides = on.filter((f) => { const o = overridesOf(f); return o.modules.length + o.limits.length > 0 || o.lifecycle; }).length;
});
recount();

export const fixtureApi = {
  listFirms: () => delay(firms.map(summaryOf)),
  listPlans: () => { recount(); return delay(plans); },
  async createPlan(input: PlanInput) {
    if (plans.some((p) => p.key === input.key)) throw new MasterAdminApiError(409, undefined, "A plan with this key already exists.");
    assertValid(input.modules);
    const p: PlanTemplate = { id: `p-${input.key}`, ...input, system: false, archived: false, version: 1, firmCount: 0, firmsWithOverrides: 0 };
    plans.push(p);
    log(undefined, "template.create", input.key, null, { name: input.name, modules: input.modules, limits: input.limits, lifecycle: input.lifecycle });
    return delay(p);
  },
  async updatePlan(id: string, input: PlanUpdateInput) {
    const p = plans.find((x) => x.id === id);
    if (!p) throw new MasterAdminApiError(404, undefined, "Plan not found.");
    if (p.system) throw new MasterAdminApiError(409, undefined, "System plans cannot be changed here.");
    if (input.modules) assertValid(input.modules);
    const old = { modules: p.modules, limits: p.limits, lifecycle: p.lifecycle };
    let affected = 0;
    if (input.applyTo === "firms-on-template") {
      for (const f of firms.filter((x) => x.planKey === p.key)) {
        const o = overridesOf(f);
        if (input.modules) for (const k of MODULE_KEYS) if (!o.modules.includes(k)) f.modules[k] = input.modules[k];
        if (input.limits) for (const k of LIMIT_KEYS) if (!o.limits.includes(k)) f.limits[k] = input.limits[k];
        if (input.lifecycle && !o.lifecycle) f.lifecycle = { ...input.lifecycle };
        f.version++; affected++;
        log(f, "template.propagate", p.key, null, null, input.note);
      }
    }
    // new-only: existing firms keep their current values (overrides are derived in this fixture)
    const frozen = input.applyTo === "new-only" ? firms.filter((f) => f.planKey === p.key).map((f) => ({ f, m: { ...f.modules }, l: { ...f.limits }, lc: { ...f.lifecycle } })) : [];
    Object.assign(p, { name: input.name ?? p.name, description: input.description ?? p.description, modules: input.modules ?? old.modules, limits: input.limits ?? old.limits, lifecycle: input.lifecycle ?? old.lifecycle, version: p.version + 1 });
    frozen.forEach(({ f, m, l, lc }) => { f.modules = m; f.limits = l; f.lifecycle = lc; });
    log(undefined, "template.update", p.key, null, { name: input.name ?? p.name, applyTo: input.applyTo }, input.note);
    recount();
    return delay({ plan: p, affectedFirms: affected });
  },
  async planImpact(id: string, change: { modules?: ModuleFlagMap; limits?: LimitMap }): Promise<PlanImpact> {
    const p = plans.find((x) => x.id === id);
    const on = firms.filter((f) => f.planKey === p?.key);
    const skipped = on.flatMap((f) => {
      const o = overridesOf(f);
      const items = [...o.modules.filter((k) => change.modules && change.modules[k] !== p!.modules[k]), ...o.limits.filter((k) => change.limits && change.limits[k] !== p!.limits[k])];
      return items.length ? [{ firmId: f.summary.id, name: f.summary.name, items }] : [];
    });
    return delay({ firmCount: on.length, firmsAffected: on.length - skipped.length, firmsSkippedItems: skipped });
  },
  async setPlanArchived(id: string, archived: boolean) {
    const p = plans.find((x) => x.id === id);
    if (!p) throw new MasterAdminApiError(404, undefined, "Plan not found.");
    if (p.system) throw new MasterAdminApiError(409, undefined, "System plans cannot be archived.");
    p.archived = archived;
    log(undefined, "template.archive", p.key, { archived: !archived }, { archived });
    return delay(p);
  },
  getEntitlements: (id: string) => delay(entitlementsOf(rec(id))),
  async putEntitlements(id: string, patch: EntitlementsPatch) {
    const f = rec(id);
    if (patch.expectedVersion !== undefined && patch.expectedVersion !== f.version) throw new MasterAdminApiError(409, undefined, "This firm was changed by someone else. Reload and try again.", { error: "This firm was changed by someone else. Reload and try again.", currentVersion: f.version });
    const t = plan(f.planKey);
    const modules = { ...f.modules, ...patch.modules };
    const lim = { ...f.limits, ...patch.limits };
    let lc = patch.lifecycle ?? f.lifecycle;
    patch.clearOverrides?.modules?.forEach((k) => (modules[k] = t.modules[k]));
    patch.clearOverrides?.limits?.forEach((k) => (lim[k] = t.limits[k]));
    if (patch.clearOverrides?.lifecycle) lc = t.lifecycle;
    assertValid(modules);
    for (const k of MODULE_KEYS) if (modules[k] !== f.modules[k]) log(f, "module.set", k, f.modules[k], modules[k], patch.note, patch.internalNote);
    for (const k of LIMIT_KEYS) if (lim[k] !== f.limits[k]) log(f, "limit.set", k, f.limits[k], lim[k], patch.note, patch.internalNote);
    if (!sameLc(lc, f.lifecycle)) log(f, "lifecycle.set", "lifecycle", f.lifecycle, lc, patch.note, patch.internalNote);
    Object.assign(f, { modules, limits: lim, lifecycle: { ...lc }, version: f.version + 1 });
    recount();
    return delay(entitlementsOf(f));
  },
  async applyTemplate(id: string, body: { templateKey: string; clearOverrides: boolean; note?: string }) {
    const f = rec(id);
    const t = plans.find((p) => p.key === body.templateKey);
    if (!t) throw new MasterAdminApiError(404, undefined, "Plan not found.");
    if (t.archived) throw new MasterAdminApiError(422, undefined, "This plan is archived and cannot be applied.");
    const before = f.planKey;
    f.planKey = t.key;
    if (body.clearOverrides) Object.assign(f, { modules: { ...t.modules }, limits: { ...t.limits }, lifecycle: { ...t.lifecycle } });
    f.version++;
    log(f, "template.apply", t.key, { template: before }, { template: t.key, clearOverrides: body.clearOverrides }, body.note);
    recount();
    return delay(entitlementsOf(f));
  },
  getAccess: (id: string): Promise<FirmAccess> => {
    const f = rec(id);
    return delay({ access: accessOf(f), legacyExpiryDeactivation: f.legacyUsers.length ? { detectedAt: "2026-10-08T00:10:00Z", users: f.legacyUsers } : null });
  },
  async putAccess(id: string, input: RenewalInput) {
    const f = rec(id);
    const ids = input.reactivateUserIds ?? [];
    if (ids.some((u) => !f.legacyUsers.some((x) => x.id === u))) throw new MasterAdminApiError(400, "VALIDATION", "Invalid request.", { error: "Invalid request.", code: "VALIDATION", fields: { reactivateUserIds: "Only users deactivated by the old expiry rule can be reactivated." } });
    log(f, "expiry.set", "subscriptionExpiryDate", f.expiresOn ?? null, input.expiryDate, input.note);
    if (ids.length) log(f, "users.reactivate", "users", { status: "inactive", userIds: ids }, { status: "active", reactivated: ids.length }, input.note);
    f.expiresOn = input.expiryDate ?? undefined;
    if (ids.length) f.legacyUsers = []; // field is cleared after use
    f.version++;
    return delay({ access: accessOf(f), reactivated: ids.length });
  },
  async audit(q: AuditQuery) {
    const items = audit.filter((e) => (!q.firmId || e.firmId === q.firmId) && (!q.actorId || e.actor.id === q.actorId) && (!q.action || e.action === q.action) && (!q.from || e.at.slice(0, 10) >= q.from) && (!q.to || e.at.slice(0, 10) <= q.to));
    const start = q.cursor ? Number(q.cursor) : 0;
    const limit = q.limit ?? 100;
    const page = items.slice(start, start + limit);
    return delay({ items: page, nextCursor: start + limit < items.length ? String(start + limit) : null });
  },
  limitAlerts: (unreadOnly: boolean) => delay({ items: alerts.filter((a) => !unreadOnly || !a.read) }),
  async markAlertsRead() { const n = alerts.filter((a) => !a.read).length; alerts.forEach((a) => (a.read = true)); return delay({ updated: n }); },
  getProvider: () => delay({ provider, updatedAt: provider ? new Date().toISOString() : null }),
  async putProvider(p: ProviderContact) {
    log(undefined, "provider.set", "provider", provider, p);
    provider = { ...p };
    return delay({ provider: { ...p }, updatedAt: new Date().toISOString() });
  },
};

/** Spreadsheet formula guard: a cell that starts with = + - @ is quoted, as the server does. */
function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Same format as the server CSV (CRLF; columns at,firm,actor,action,item,before,after,note,internalNote). Test support only: the app downloads the server's CSV. */
export function auditToCsv(items: AuditEntry[]): string {
  const rows = items.map((e) => [e.at, e.firmName ?? "", e.actor.name, e.action, e.item, e.before, e.after, e.note, e.internalNote].map(csvCell).join(","));
  return ["at,firm,actor,action,item,before,after,note,internalNote", ...rows].join("\r\n") + "\r\n";
}

