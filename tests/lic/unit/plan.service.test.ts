import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { firmCache, invalidateAll } from "@/lib/entitlements/cache";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { LEGACY_BASIC, builtInTemplate } from "@/lib/entitlements/templates";
import { MODULE_KEYS } from "@/lib/modules/registry";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import {
    applyTemplateToFirm,
    createPlan,
    currentFirmValues,
    diffOverrides,
    getFirmEntitlements,
    listPlans,
    planFirmChange,
    planImpact,
    setFirmOverrides,
    setPlanArchived,
    templateValues,
    updatePlan,
} from "@/lib/services/plan.service";
import { PlanError } from "@/lib/services/planHttp";
import { getDb, resetAll } from "../../ws/helpers";

const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Raj", role: "masterAdmin" }, requestIp: null, source: "web" };
const allOn = Object.fromEntries(MODULE_KEYS.map((key) => [key, true]));
const noLimits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
const lifecycle = { graceDays: 5, readOnlyDays: 30 };

async function seedFirm(name: string, extra: Record<string, unknown> = {}): Promise<string> {
    const db = await getDb();
    const { insertedId } = await db.collection("firms").insertOne({ name, type: "distributor", subscriptionTier: "basic", enableWhatsApp: true, ...extra });
    return insertedId.toString();
}

const firmDoc = async (id: string) => (await getDb()).collection("firms").findOne({ _id: new ObjectId(id) });
const auditFor = async (firmId: string | null, action?: string) =>
    (await getDb()).collection("entitlementAudit").find({ firmId: firmId ? new ObjectId(firmId) : null, ...(action ? { action } : {}) }).toArray();

async function rejection(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error("expected a rejection");
}

beforeEach(async () => {
    await resetAll();
    invalidateAll();
});

describe("pure helpers", () => {
    const legacy = builtInTemplate(LEGACY_BASIC)!;

    it("a firm that follows its template has no overrides; a differing item is an override", () => {
        const values = templateValues(legacy);
        expect(diffOverrides(values, legacy)).toEqual({ modules: [], limits: [], lifecycle: false });
        expect(diffOverrides({ ...values, limits: { ...values.limits, employees: 9 } }, legacy).limits).toEqual(["employees"]);
    });

    it("planFirmChange leaves overridden items alone and reports them as skipped", () => {
        const current = { ...templateValues(legacy), overrides: { modules: [], limits: ["employees" as const], lifecycle: false } };
        current.limits = { ...current.limits, employees: 9 };
        const next = { ...templateValues(legacy), limits: { ...legacy.limits, employees: 4, monthlyServiceRequests: 50 } } as ReturnType<typeof templateValues>;
        const change = planFirmChange(current, legacy, next);
        expect(change.values.limits.employees).toBe(9);
        expect(change.values.limits.monthlyServiceRequests).toBe(50);
        expect(change.skipped).toEqual(["limits.employees"]);
        expect(change.diff.items).toEqual(["limits.monthlyServiceRequests"]);
    });

    it("planFirmChange refuses module changes that would break a firm's own dependencies", () => {
        const current = { ...templateValues(legacy), overrides: { modules: [], limits: [], lifecycle: false } };
        const next = templateValues(legacy);
        next.modules = { ...next.modules, "service-centers": false };
        const change = planFirmChange(current, legacy, next);
        expect(change.values.modules["service-centers"]).toBe(true);
        expect(change.values.overrides.modules).toContain("service-centers");
        expect(change.skipped).toContain("modules.service-centers");
    });

    it("currentFirmValues of a lazy Legacy firm follows its WhatsApp switch and does not mark it overridden", () => {
        const firm = { _id: new ObjectId(), enableWhatsApp: false, subscriptionTier: "basic" as const };
        const values = currentFirmValues(firm, legacy);
        expect(values.modules["whatsapp-notifications"]).toBe(false);
        expect(values.overrides.modules).toEqual([]);
    });
});

describe("plans", () => {
    it("lists the five seeded templates with firm counts", async () => {
        await seedFirm("A");
        await seedFirm("B", { subscriptionTier: "advanced" });
        await seedFirm("SC", { type: "service-center" });
        const plans = await listPlans();
        expect(plans.map((p) => p.key)).toEqual(["legacy-basic", "legacy-advanced", "basic", "pro", "enterprise"]);
        expect(plans.find((p) => p.key === "legacy-basic")).toMatchObject({ system: true, firmCount: 1, firmsWithOverrides: 0 });
        expect(plans.find((p) => p.key === "legacy-advanced")?.firmCount).toBe(1);
        expect(plans.find((p) => p.key === "pro")?.firmCount).toBe(0);
    });

    it("creates a plan, rejects a duplicate key and bad input", async () => {
        const { id, key, version } = await createPlan({ key: "gold", name: "Gold", modules: allOn, limits: noLimits, lifecycle }, ctx);
        expect({ key, version }).toEqual({ key: "gold", version: 1 });
        expect(ObjectId.isValid(id)).toBe(true);
        expect(await rejection(createPlan({ key: "gold", name: "Gold 2", modules: allOn, limits: noLimits, lifecycle }, ctx))).toMatchObject({ status: 409 });
        expect(await rejection(createPlan({ key: "X", name: "Bad", modules: allOn, limits: noLimits, lifecycle }, ctx))).toMatchObject({ status: 400, extra: { code: "VALIDATION" } });
        expect(await rejection(createPlan({ key: "neg", name: "Bad", modules: allOn, limits: { ...noLimits, employees: -1 }, lifecycle }, ctx))).toMatchObject({ status: 400 });
        expect(await auditFor(null, "template.create")).toHaveLength(1);
    });

    it("rejects a module combination that breaks a dependency with the 422 body", async () => {
        const err = await rejection(createPlan({ key: "broken", name: "Broken", modules: { ...allOn, "service-centers": false }, limits: noLimits, lifecycle }, ctx));
        expect(isEntitlementError(err)).toBe(true);
        expect((err as { status: number }).status).toBe(422);
        const body = (err as { toBody(): Record<string, unknown> }).toBody();
        expect(body.code).toBe("MODULE_DEPENDENCY");
        expect(JSON.stringify(body.missing)).toContain("transport-challans");
        expect((await listPlans()).some((p) => p.key === "broken")).toBe(false);
    });

    it("system plans can be edited but not renamed, archived or unarchived", async () => {
        const legacy = (await listPlans()).find((p) => p.key === "legacy-basic")!;
        expect(await rejection(updatePlan(legacy.id, { name: "Renamed" }, ctx))).toMatchObject({ status: 409 });
        expect(await rejection(setPlanArchived(legacy.id, true, ctx))).toMatchObject({ status: 409 });
        const edited = await updatePlan(legacy.id, { limits: { employees: 3 } }, ctx);
        expect(edited.plan).toMatchObject({ version: 2, limits: { employees: 3 } });
        expect(edited.affectedFirms).toBe(0);
    });

    it("archived plans cannot be applied to a firm, unarchived ones can", async () => {
        const plan = await createPlan({ key: "gold", name: "Gold", modules: allOn, limits: noLimits, lifecycle }, ctx);
        const firmId = await seedFirm("A");
        await setPlanArchived(plan.id, true, ctx);
        expect(await rejection(applyTemplateToFirm(firmId, { templateKey: "gold", clearOverrides: false }, ctx))).toMatchObject({ status: 422 });
        await setPlanArchived(plan.id, false, ctx);
        const view = await applyTemplateToFirm(firmId, { templateKey: "gold", clearOverrides: false }, ctx);
        expect(view.plan.templateKey).toBe("gold");
    });
});

describe("firm overrides", () => {
    it("materializes a lazy Legacy firm on first write, bumps the version and invalidates the cache", async () => {
        const firmId = await seedFirm("A");
        firmCache.set(firmId, { _id: new ObjectId(firmId), planted: true } as never);
        const view = await setFirmOverrides(firmId, { modules: { "tally-billing": false }, limits: { employees: 10 }, note: "Upgraded", internalNote: "UPI" }, ctx);
        expect(view.version).toBe(1);
        expect(view.modules["tally-billing"]).toBe(false);
        expect(view.limits.employees).toBe(10);
        expect(view.overrides).toMatchObject({ modules: ["tally-billing"], limits: ["employees"], lifecycle: false });
        expect(view.templateValues).toMatchObject({ modules: { "tally-billing": true }, limits: { employees: 2 } });
        expect(view.plan).toMatchObject({ templateKey: "legacy-basic", name: "Legacy (Basic)" });
        expect(firmCache.get(firmId)).not.toHaveProperty("planted");
        const doc = await firmDoc(firmId);
        expect(doc?.entitlements.version).toBe(1);
        expect(doc?.plan.templateKey).toBe("legacy-basic");

        const second = await setFirmOverrides(firmId, { limits: { employees: 11 } }, ctx);
        expect(second.version).toBe(2);
        const audit = await auditFor(firmId);
        expect(audit.map((a) => `${a.action}:${a.item}`).sort()).toEqual(["limit.set:employees", "limit.set:employees", "module.set:tally-billing"]);
        const tally = audit.find((a) => a.item === "tally-billing")!;
        expect(tally).toMatchObject({ before: true, after: false, note: "Upgraded", internalNote: "UPI", actor: ctx.actor, source: "web" });
    });

    it("a value equal to the template is not an override, and clearOverrides resets to the template", async () => {
        const firmId = await seedFirm("A");
        await setFirmOverrides(firmId, { limits: { employees: 10 } }, ctx);
        const same = await setFirmOverrides(firmId, { limits: { employees: 2 } }, ctx);
        expect(same.overrides.limits).toEqual([]);
        await setFirmOverrides(firmId, { limits: { employees: 10 }, lifecycle: { graceDays: 1, readOnlyDays: 2 } }, ctx);
        const cleared = await setFirmOverrides(firmId, { clearOverrides: { limits: ["employees"], lifecycle: true } }, ctx);
        expect(cleared.limits.employees).toBe(2);
        expect(cleared.lifecycle).toEqual(lifecycle);
        expect(cleared.overrides).toEqual({ modules: [], limits: [], lifecycle: false });
    });

    it("answers 422 MODULE_DEPENDENCY and saves nothing when a dependency would break", async () => {
        const firmId = await seedFirm("A");
        const err = await rejection(setFirmOverrides(firmId, { modules: { "service-centers": false } }, ctx));
        expect(isEntitlementError(err)).toBe(true);
        expect((err as { toBody(): Record<string, unknown> }).toBody()).toMatchObject({ code: "MODULE_DEPENDENCY", error: "These modules depend on each other." });
        expect((await firmDoc(firmId))?.entitlements).toBeUndefined();
        expect(await auditFor(firmId)).toHaveLength(0);
    });

    it("refuses a stale expectedVersion with 409 and writes nothing", async () => {
        const firmId = await seedFirm("A");
        await setFirmOverrides(firmId, { limits: { products: 5 } }, ctx);
        const err = await rejection(setFirmOverrides(firmId, { limits: { products: 6 }, expectedVersion: 0 }, ctx));
        expect(err).toBeInstanceOf(PlanError);
        expect((err as PlanError).status).toBe(409);
        expect((await getFirmEntitlements(firmId)).limits.products).toBe(5);
        expect((await setFirmOverrides(firmId, { limits: { products: 6 }, expectedVersion: 1 }, ctx)).version).toBe(2);
    });

    it("validates the body: unknown keys, bad limits, empty change, unknown firm", async () => {
        const firmId = await seedFirm("A");
        expect(await rejection(setFirmOverrides(firmId, { modules: { nope: true } }, ctx))).toMatchObject({ status: 400 });
        expect(await rejection(setFirmOverrides(firmId, { limits: { employees: 1.5 } }, ctx))).toMatchObject({ status: 400 });
        expect(await rejection(setFirmOverrides(firmId, {}, ctx))).toMatchObject({ status: 400 });
        expect(await rejection(setFirmOverrides(new ObjectId().toString(), { limits: { employees: 1 } }, ctx))).toMatchObject({ status: 404 });
    });

    it("mirrors M18 to enableWhatsApp and never changes another firm or any user", async () => {
        const a = await seedFirm("A");
        const b = await seedFirm("B");
        const db = await getDb();
        await db.collection("users").insertMany([
            { name: "U1", role: "firmAdmin", status: "active", firmId: new ObjectId(a) },
            { name: "U2", role: "employee", status: "active", firmId: new ObjectId(b) },
        ]);
        const usersBefore = await db.collection("users").find({}).sort({ name: 1 }).toArray();
        const bBefore = await firmDoc(b);

        await setFirmOverrides(a, { modules: { "whatsapp-notifications": false, "tally-billing": false }, limits: { employees: 7 } }, ctx);
        await applyTemplateToFirm(a, { templateKey: "pro", clearOverrides: true }, ctx);

        expect((await firmDoc(a))?.enableWhatsApp).toBe(true);
        expect(await firmDoc(b)).toEqual(bBefore);
        expect(await db.collection("users").find({}).sort({ name: 1 }).toArray()).toEqual(usersBefore);
        expect(await auditFor(b)).toHaveLength(0);
    });
});

describe("apply template", () => {
    it("with clearOverrides takes the template as is; without it overridden items stay", async () => {
        const firmId = await seedFirm("A");
        await createPlan({ key: "gold", name: "Gold", modules: { ...allOn, "tally-billing": false }, limits: { ...noLimits, employees: 20 }, lifecycle }, ctx);
        await setFirmOverrides(firmId, { limits: { employees: 99 } }, ctx);

        const kept = await applyTemplateToFirm(firmId, { templateKey: "gold", clearOverrides: false, note: "Move to Gold" }, ctx);
        expect(kept.limits.employees).toBe(99);
        expect(kept.modules["tally-billing"]).toBe(false);
        expect(kept.plan.templateKey).toBe("gold");
        expect(kept.overrides.limits).toEqual(["employees"]);

        const reset = await applyTemplateToFirm(firmId, { templateKey: "gold", clearOverrides: true }, ctx);
        expect(reset.limits.employees).toBe(20);
        expect(reset.overrides).toEqual({ modules: [], limits: [], lifecycle: false });
        expect((await auditFor(firmId, "template.apply")).map((a) => a.note)).toContain("Move to Gold");
    });

    it("reset to Legacy keeps the firm's own WhatsApp switch and the Legacy tier mirror", async () => {
        const firmId = await seedFirm("A", { enableWhatsApp: false });
        const view = await applyTemplateToFirm(firmId, { templateKey: "legacy-advanced", clearOverrides: true }, ctx);
        expect(view.modules["whatsapp-notifications"]).toBe(false);
        expect(view.limits.monthlyServiceRequests).toBe(200);
        expect((await firmDoc(firmId))?.subscriptionTier).toBe("advanced");
    });

    it("answers 404 for an unknown template", async () => {
        const firmId = await seedFirm("A");
        expect(await rejection(applyTemplateToFirm(firmId, { templateKey: "nope", clearOverrides: true }, ctx))).toMatchObject({ status: 404 });
    });
});

describe("template edit and propagation", () => {
    async function setup() {
        const plan = await createPlan({ key: "gold", name: "Gold", modules: allOn, limits: { ...noLimits, employees: 10 }, lifecycle }, ctx);
        const [a, b, other] = [await seedFirm("A"), await seedFirm("B"), await seedFirm("Other")];
        await applyTemplateToFirm(a, { templateKey: "gold", clearOverrides: true }, ctx);
        await applyTemplateToFirm(b, { templateKey: "gold", clearOverrides: true }, ctx);
        await setFirmOverrides(a, { limits: { employees: 50 } }, ctx);
        return { plan, a, b, other };
    }

    it("new-only changes the template and no firm", async () => {
        const { plan, a, b } = await setup();
        const before = [await firmDoc(a), await firmDoc(b)];
        const result = await updatePlan(plan.id, { limits: { employees: 20 }, modules: { "tally-billing": false }, applyTo: "new-only" }, ctx);
        expect(result.affectedFirms).toBe(0);
        expect(result.plan).toMatchObject({ version: 2, limits: { employees: 20 } });
        expect([await firmDoc(a), await firmDoc(b)]).toEqual(before);
        expect(await auditFor(null, "template.update")).toHaveLength(1);
        expect(await auditFor(a, "template.propagate")).toHaveLength(0);
    });

    it("dry run reports the impact and writes nothing", async () => {
        const { plan, a, b } = await setup();
        const before = [await firmDoc(a), await firmDoc(b)];
        const impact = await planImpact(plan.id, { limits: { employees: 20 }, modules: { "tally-billing": false } });
        expect(impact).toEqual({ firmCount: 2, firmsAffected: 2, firmsSkippedItems: [{ firmId: a, name: "A", items: ["limits.employees"] }] });
        expect([await firmDoc(a), await firmDoc(b)]).toEqual(before);
        expect((await listPlans()).find((p) => p.key === "gold")).toMatchObject({ version: 1, firmCount: 2, firmsWithOverrides: 1 });
        expect(await rejection(planImpact(plan.id, { modules: { "service-centers": false } }))).toMatchObject({ status: 422 });
    });

    it("firms-on-template changes only non-overridden items, one audit entry per firm, other firms untouched", async () => {
        const { plan, a, b, other } = await setup();
        const otherBefore = await firmDoc(other);
        const aVersion = (await firmDoc(a))?.entitlements.version;

        const result = await updatePlan(plan.id, { limits: { employees: 20 }, modules: { "tally-billing": false }, applyTo: "firms-on-template", note: "Pro update" }, ctx);
        expect(result.affectedFirms).toBe(2);

        const viewA = await getFirmEntitlements(a);
        const viewB = await getFirmEntitlements(b);
        expect(viewA.limits.employees).toBe(50);
        expect(viewA.modules["tally-billing"]).toBe(false);
        expect(viewB.limits.employees).toBe(20);
        expect(viewB.modules["tally-billing"]).toBe(false);
        expect((await firmDoc(a))?.entitlements.version).toBe(aVersion + 1);
        expect((await firmDoc(a))?.plan.templateVersion).toBe(2);

        for (const id of [a, b]) {
            const entries = await auditFor(id, "template.propagate");
            expect(entries).toHaveLength(1);
            expect(entries[0].note).toBe("Pro update");
        }
        expect((await auditFor(a, "template.propagate"))[0].after).toEqual({ "modules.tally-billing": false });
        expect(await firmDoc(other)).toEqual(otherBefore);
        expect(await auditFor(other)).toHaveLength(0);
    });

    it("a second identical edit propagates nothing", async () => {
        const { plan } = await setup();
        await updatePlan(plan.id, { limits: { employees: 20 }, applyTo: "firms-on-template" }, ctx);
        const again = await updatePlan(plan.id, { limits: { employees: 20 }, applyTo: "firms-on-template" }, ctx);
        expect(again.affectedFirms).toBe(0);
    });

    it("editing Legacy to firms-on-template reaches lazy Legacy firms and keeps their WhatsApp switch", async () => {
        const lazy = await seedFirm("Lazy", { enableWhatsApp: false });
        const legacy = (await listPlans()).find((p) => p.key === "legacy-basic")!;
        const result = await updatePlan(legacy.id, { limits: { employees: 3 }, applyTo: "firms-on-template" }, ctx);
        expect(result.affectedFirms).toBe(1);
        const view = await getFirmEntitlements(lazy);
        expect(view.limits.employees).toBe(3);
        expect(view.modules["whatsapp-notifications"]).toBe(false);
        expect(view.version).toBe(1);
    });
});
