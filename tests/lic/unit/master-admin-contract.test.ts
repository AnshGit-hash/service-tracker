// Contract test (T-134): the master-admin UI's types, request bodies, fixtures and labels against the REAL backend
// (plan.service, entitlementAudit.service, providerSettings.service, planHttp). A backend change that the UI has not
// followed fails here. Needs the local test MongoDB like the other service tests (use port 27019, database *_test).

import { readFileSync } from "node:fs";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { ModuleDependencyError } from "@/lib/entitlements/errors";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { listAudit, auditToCsv as serverCsv, type AuditContext } from "@/lib/services/entitlementAudit.service";
import {
    applyTemplateSchema, applyTemplateToFirm, createPlan, createPlanSchema, firmOverrideSchema, getFirmEntitlements, impactQuerySchema, listPlans,
    planImpact, setFirmOverrides, setPlanArchived, summarizeFirms, updatePlan, updatePlanSchema,
} from "@/lib/services/plan.service";
import { PlanError } from "@/lib/services/planHttp";
import { getProviderSetting, providerSchema, setProviderSetting } from "@/lib/services/providerSettings.service";
import { accessSchema, getFirmAccess } from "@/lib/services/firmAccess.service";
import { fixtureApi } from "@/components/master-admin/fixtures";
import { MasterAdminApiError, errorMessage, isConflict, isDependencyError, isValidationError } from "@/components/master-admin/errors";
import {
    actorName, auditActionLabel, auditToCsv, buildEntitlementsPatch, buildPlanCreateBody, buildPlanUpdateBody, dependencyErrorToPrompt, describeAuditChange,
    templateBaseOf, planToggle,
} from "@/components/master-admin/logic";
import type { AuditEntry, FirmEntitlements, LimitMap, ModuleFlagMap } from "@/components/master-admin/types";
import { getDb, resetAll } from "../../ws/helpers";

const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Raj", role: "masterAdmin" }, requestIp: null, source: "web" };
const noLimits: LimitMap = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
const LC = { graceDays: 5, readOnlyDays: 30 };
const allOn = Object.fromEntries(MODULE_KEYS.map((k) => [k, true])) as ModuleFlagMap;
const baseModules = Object.fromEntries(MODULE_KEYS.map((k) => [k, ["service-requests", "contacts", "products", "companies"].includes(k)])) as ModuleFlagMap;

async function seedFirm(name: string): Promise<string> {
    const db = await getDb();
    const { insertedId } = await db.collection("firms").insertOne({ name, type: "distributor", subscriptionTier: "basic", enableWhatsApp: true });
    return insertedId.toString();
}
async function refusal(p: Promise<unknown>): Promise<PlanError | ModuleDependencyError> {
    try { await p; } catch (e) { return e as PlanError; }
    throw new Error("expected a refusal");
}

/** Differences in structure between a real backend value and the fixture the UI is built on. null/undefined match anything. */
const OPTIONAL = new Set(["expiresOn", "graceEndsOn", "readOnlyEndsOn", "period", "lifecycle"]);
const OPAQUE = new Set(["before", "after"]);
function drift(real: unknown, fix: unknown, path = "$"): string[] {
    if (real === null || real === undefined || fix === null || fix === undefined) return [];
    if (Array.isArray(real) || Array.isArray(fix)) {
        if (!Array.isArray(real) || !Array.isArray(fix)) return [`${path}: array vs ${typeof (Array.isArray(real) ? fix : real)}`];
        return real.length && fix.length ? drift(real[0], fix[0], `${path}[0]`) : [];
    }
    if (typeof real !== typeof fix) return [`${path}: ${typeof real} vs ${typeof fix}`];
    if (typeof real !== "object") return [];
    const r = real as Record<string, unknown>, f = fix as Record<string, unknown>;
    const out: string[] = [];
    for (const k of new Set([...Object.keys(r), ...Object.keys(f)])) {
        if (!(k in r) || !(k in f)) { if (!OPTIONAL.has(k) && !(k in r ? r[k] == null : f[k] == null)) out.push(`${path}.${k}: only in ${k in r ? "backend" : "fixture"}`); continue; }
        if (OPAQUE.has(k) || (path.endsWith("templateValues") )) continue;
        out.push(...drift(r[k], f[k], `${path}.${k}`));
    }
    return out;
}
const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

beforeEach(async () => { await resetAll(); invalidateAll(); });

describe("response shapes: backend vs the UI types and fixtures", () => {
    it("GET plans", async () => {
        const real = json(await listPlans());
        const fixture = (await fixtureApi.listPlans())[3];
        expect(real.length).toBeGreaterThan(0);
        expect(drift(real[0], fixture, "plan")).toEqual([]);
        expect(real.map((p) => p.key)).toEqual(expect.arrayContaining(["legacy-basic", "legacy-advanced"]));
    });

    it("GET firm entitlements (with overrides, usage and access)", async () => {
        const id = await seedFirm("Contract Firm");
        const first = await getFirmEntitlements(id);
        await setFirmOverrides(id, { modules: { "tally-billing": false }, limits: { employees: 3 }, note: "n", expectedVersion: first.version }, ctx);
        const real = json(await getFirmEntitlements(id));
        const fixture = await fixtureApi.getEntitlements("fx-sharma");
        expect(drift(real, fixture, "ent")).toEqual([]);
        // The UI rebuilds template values from these: it must find them where it looks.
        const typed = real as unknown as FirmEntitlements;
        expect(typed.overrides.limits).toEqual(["employees"]);
        expect(templateBaseOf(typed).limits.employees).toBe(typed.templateValues.limits?.employees);
    });

    it("GET firms rows carry the L2 summary fields", async () => {
        const id = await seedFirm("Row Firm");
        const real = json(Object.fromEntries(await summarizeFirms([id])))[id];
        const fixture = (await fixtureApi.listFirms())[0];
        for (const k of ["plan", "modulesOn", "modulesTotal", "overridden", "access", "limitAlerts"] as const) expect(drift(real[k], fixture[k], k)).toEqual([]);
        expect(real.modulesTotal).toBe(20);
    });

    it("GET plans/[id]/impact", async () => {
        const plans = await listPlans();
        const pro = plans.find((p) => !p.system)! ?? plans[0];
        const real = json(await planImpact(pro.id, { modules: pro.modules }));
        const fixture = await fixtureApi.planImpact("p-pro", {});
        expect(drift(real, fixture, "impact")).toEqual([]);
    });

    it("GET audit entries (and the system actor)", async () => {
        const id = await seedFirm("Audit Firm");
        const e = await getFirmEntitlements(id);
        await setFirmOverrides(id, { limits: { employees: 4 }, note: "why", internalNote: "me only", expectedVersion: e.version }, ctx);
        const real = json((await listAudit({ firmId: id })).items);
        const fixture = (await fixtureApi.audit({ firmId: "fx-sharma" })).items;
        expect(real[0]).toMatchObject({ action: "limit.set", item: "employees", before: 2, after: 4, note: "why", internalNote: "me only", firmName: "Audit Firm" });
        expect(drift(real[0], fixture[0], "audit")).toEqual([]);
        expect(fixture.some((x) => x.actor.id === null)).toBe(true); // the UI is exercised with a system actor
        expect(actorName({ id: null, name: "system:migration", role: "system" })).toBe("System (migration)");
    });

    it("provider setting: null before it is set, then the same shape as the fixture", async () => {
        expect(await getProviderSetting()).toEqual({ provider: null, updatedAt: null });
        expect((await fixtureApi.getProvider()).provider).toBeNull();
        const real = json(await setProviderSetting({ name: "Help", email: "", phone: "+91 99999 00000" }, ctx));
        expect(real.provider).toEqual({ name: "Help", email: null, phone: "+91 99999 00000" });
        const fixture = await fixtureApi.putProvider({ name: "Help", email: null, phone: "+91 99999 00000" });
        expect(drift(real, fixture, "provider")).toEqual([]);
    });

    it("the CSV the fixtures build is the server CSV format", async () => {
        const id = await seedFirm("Csv Firm");
        const e = await getFirmEntitlements(id);
        await setFirmOverrides(id, { limits: { employees: 4 }, note: '=cmd, "x"', expectedVersion: e.version }, ctx);
        const items = json((await listAudit({ firmId: id })).items) as unknown as AuditEntry[];
        expect(auditToCsv(items)).toBe(serverCsv(items as never));
    });
});

describe("renewal (access)", () => {
    it("GET access: backend shape equals the fixture shape; users may have a null email", async () => {
        const db = await getDb();
        const id = await seedFirm("Renew Firm");
        const { insertedId: userId } = await db.collection("users").insertOne({ name: "Ravi", role: "employee", status: "inactive", firmId: new ObjectId(id) });
        await db.collection("firms").updateOne({ _id: new ObjectId(id) }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [userId] } } });
        const real = json(await getFirmAccess(id));
        const fixture = await fixtureApi.getAccess("fx-oldtown");
        expect(drift(real, fixture, "access")).toEqual([]);
        expect(real.legacyExpiryDeactivation?.users[0]).toMatchObject({ id: userId.toString(), name: "Ravi", role: "employee", email: null });
    });

    it("PUT access bodies from the dialog pass the backend schema", () => {
        expect(accessSchema.safeParse({ expiryDate: "2027-03-31", note: "n", reactivateUserIds: ["0123456789abcdef01234567"] }).success).toBe(true);
        expect(accessSchema.safeParse({ expiryDate: null }).success).toBe(true);
    });

    it("limit alert rows keep the keys the UI reads", async () => {
        const fixture = (await fixtureApi.limitAlerts(false)).items[0];
        expect(Object.keys(fixture).sort()).toEqual(["at", "firmId", "firmName", "period", "read", "resource", "threshold"]);
    });
});

describe("error bodies", () => {
    it("409 carries currentVersion; the UI reads it", async () => {
        const id = await seedFirm("Conflict Firm");
        const err = (await refusal(setFirmOverrides(id, { limits: { employees: 1 }, expectedVersion: 99 }, ctx))) as PlanError;
        expect(err.status).toBe(409);
        expect(typeof (err.toBody().currentVersion)).toBe("number");
        const ui = new MasterAdminApiError(err.status, undefined, err.message, err.toBody());
        expect(isConflict(ui)).toBe(true);
        expect(ui.currentVersion).toBe(err.toBody().currentVersion);
        // fixture 409 has the same keys
        const ent = await fixtureApi.getEntitlements("fx-lakshmi");
        const fx = (await fixtureApi.putEntitlements("fx-lakshmi", { limits: { employees: 1 }, expectedVersion: ent.version + 3 }).catch((e) => e)) as MasterAdminApiError;
        expect(Object.keys(fx.body as object).sort()).toEqual(Object.keys(err.toBody()).sort());
    });

    it("400 VALIDATION has per-field messages", async () => {
        const err = (await refusal(createPlan({ key: "X", name: "", modules: {}, limits: {}, lifecycle: {} }, ctx))) as PlanError;
        const body = err.toBody() as { code: string; fields: Record<string, string> };
        expect(err.status).toBe(400);
        expect(body.code).toBe("VALIDATION");
        expect(Object.keys(body.fields)).toEqual(expect.arrayContaining(["key", "name"]));
        const ui = new MasterAdminApiError(400, body.code, err.message, body);
        expect(isValidationError(ui)).toBe(true);
        expect(errorMessage(ui)).toContain("key:");
    });

    it("unknown template is 404; an archived template is 422 without a code", async () => {
        const id = await seedFirm("Apply Firm");
        const missing = (await refusal(applyTemplateToFirm(id, { templateKey: "nope", clearOverrides: true }, ctx))) as PlanError;
        expect(missing.status).toBe(404);
        const plan = await createPlan({ key: "old-offer", name: "Old offer", modules: baseModules, limits: noLimits, lifecycle: LC }, ctx);
        await setPlanArchived(plan.id, true, ctx);
        const archived = (await refusal(applyTemplateToFirm(id, { templateKey: "old-offer", clearOverrides: true }, ctx))) as PlanError;
        expect(archived.status).toBe(422);
        expect(archived.toBody().code).toBeUndefined();
        const fx = (await fixtureApi.applyTemplate("fx-acme", { templateKey: "starter-2025", clearOverrides: true }).catch((e) => e)) as MasterAdminApiError;
        expect([fx.status, fx.code]).toEqual([422, undefined]);
        const gone = (await fixtureApi.applyTemplate("fx-acme", { templateKey: "nope", clearOverrides: true }).catch((e) => e)) as MasterAdminApiError;
        expect(gone.status).toBe(404);
    });

    it("422 MODULE_DEPENDENCY: the UI turns the real body into prompts, and fixtures send the same shape", async () => {
        const id = await seedFirm("Dep Firm");
        const e = await getFirmEntitlements(id);
        const err = (await refusal(setFirmOverrides(id, { modules: { "service-requests": false }, expectedVersion: e.version }, ctx))) as ModuleDependencyError;
        const body = json(err.toBody()) as unknown as { code: string; missing: unknown[]; dependants: unknown[] };
        expect(body.code).toBe("MODULE_DEPENDENCY");
        const ui = new MasterAdminApiError(422, body.code, err.message, body);
        expect(isDependencyError(ui)).toBe(true);
        const prompt = dependencyErrorToPrompt(body as never);
        expect(prompt.disable.length + prompt.enable.length).toBeGreaterThan(0);
        // a missing requirement body too (engineers need on-site or installation)
        const enable = (await refusal(updatePlan((await createPlan({ key: "p-dep", name: "Dep", modules: baseModules, limits: noLimits, lifecycle: LC }, ctx)).id, { modules: { engineers: true }, applyTo: "new-only" }, ctx))) as ModuleDependencyError;
        const missingBody = json(enable.toBody()) as never;
        expect(dependencyErrorToPrompt(missingBody).enable).toEqual(["on-site"]);
        const fx = (await fixtureApi.putEntitlements("fx-lakshmi", { modules: { "transport-challans": true } }).catch((x) => x)) as MasterAdminApiError;
        expect(drift(fx.body, body, "422")).toEqual([]);
    });
});

describe("request bodies the UI builds are accepted by the backend schemas", () => {
    const ent = {
        firmId: "f", modules: { ...baseModules, "tally-billing": true }, limits: { ...noLimits, employees: 10 }, lifecycle: LC,
        overrides: { modules: ["tally-billing"], limits: ["employees"], lifecycle: false }, version: 7,
    } as unknown as FirmEntitlements;
    const base = { modules: baseModules, limits: { ...noLimits, employees: 5 }, lifecycle: LC };

    it("PUT entitlements (values, null, 0, clearOverrides, notes, expectedVersion)", () => {
        const draft = { modules: { ...ent.modules, stock: true, "tally-billing": false }, limits: { ...ent.limits, employees: 5, branches: 0, storageGb: null }, lifecycle: { graceDays: 7, readOnlyDays: 0 } };
        const patch = buildEntitlementsPatch(ent, draft, base, { note: "n", internalNote: "i" });
        expect(patch).not.toBeNull();
        expect(firmOverrideSchema.safeParse(patch).success).toBe(true);
        expect(patch?.clearOverrides).toEqual({ modules: ["tally-billing"], limits: ["employees"] });
    });

    it("POST apply-template", () => expect(applyTemplateSchema.safeParse({ templateKey: "pro", clearOverrides: true, note: "x" }).success).toBe(true));

    it("POST plans and PUT plans/[id] (full maps, applyTo, note)", () => {
        const form = { key: "pro-plus", name: " Pro Plus ", description: " d ", modules: baseModules, limits: noLimits, lifecycle: LC, note: "n" };
        expect(createPlanSchema.safeParse(buildPlanCreateBody(form)).success).toBe(true);
        const edit = { nameChanged: true, descChanged: true, name: "N", description: "D", changes: [{ id: "m", kind: "module" as const, label: "", from: "", to: "" }, { id: "l", kind: "limit" as const, label: "", from: "", to: "" }, { id: "c", kind: "lifecycle" as const, label: "", from: "", to: "" }], modules: baseModules, limits: noLimits, lifecycle: LC };
        for (const applyTo of ["new-only", "firms-on-template"] as const) expect(updatePlanSchema.safeParse(buildPlanUpdateBody({ ...edit, applyTo, note: "n" })).success).toBe(true);
        expect(updatePlanSchema.safeParse(buildPlanUpdateBody({ ...edit, changes: [], nameChanged: false, descChanged: false, applyTo: "new-only" })).success).toBe(true);
    });

    it("GET impact query objects and PUT provider", () => {
        expect(impactQuerySchema.safeParse({ modules: allOn, limits: noLimits, lifecycle: LC }).success).toBe(true);
        expect(providerSchema.safeParse({ name: "Help", email: null, phone: "+91 99999 00000" }).success).toBe(true);
        expect(providerSchema.safeParse({ name: "Help", email: "a@b.co", phone: null }).success).toBe(true);
    });

    it("every UI dependency prompt result is a module set the backend accepts", async () => {
        const id = await seedFirm("Prompt Firm");
        const e = await getFirmEntitlements(id);
        const { result } = planToggle(e.modules, "service-requests", false);
        const saved = await setFirmOverrides(id, { modules: result, expectedVersion: e.version }, ctx);
        expect(saved.modules["service-requests"]).toBe(false);
    });
});

describe("audit labels", () => {
    it("every backend AuditAction has a label (add one in logic.ts when the backend adds an action)", () => {
        const src = readFileSync("lib/services/entitlementAudit.service.ts", "utf8");
        const union = src.slice(src.indexOf("export type AuditAction ="), src.indexOf(";", src.indexOf("export type AuditAction =")));
        const actions = [...union.matchAll(/"([a-z.]+)"/g)].map((m) => m[1]);
        expect(actions.length).toBeGreaterThan(10);
        for (const a of actions) expect(auditActionLabel(a), a).not.toBe(a);
    });

    it("describes what the real writes record", async () => {
        const id = await seedFirm("Label Firm");
        const e = await getFirmEntitlements(id);
        await setFirmOverrides(id, { limits: { employees: 4 }, modules: { "tally-billing": false }, lifecycle: { graceDays: 9, readOnlyDays: 3 }, expectedVersion: e.version }, ctx);
        await applyTemplateToFirm(id, { templateKey: "legacy-advanced", clearOverrides: true }, ctx);
        const lines = (json((await listAudit({ firmId: id })).items) as AuditEntry[]).map((x) => describeAuditChange(x));
        expect(lines).toEqual(expect.arrayContaining(["Employees limit 2 -> 4", "Tally Billing On -> Off", "Grace and read-only days 5 + 30 -> 9 + 3"]));
        expect(lines.some((l: string) => l.startsWith("Plan legacy-basic -> legacy-advanced"))).toBe(true);
    });
});
