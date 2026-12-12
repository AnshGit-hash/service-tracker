// R1 code review fixes owned by the backend (docs/REVIEW_LIC_R1.md): M4 atomic writes, L1 audit ip, L7 Legacy M18, L10 list fixes.

import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { invalidateAll } from "@/lib/entitlements/cache";
import { auditContextFrom, type AuditContext } from "@/lib/services/entitlementAudit.service";
import * as audit from "@/lib/services/entitlementAudit.service";
import { setFirmExpiry } from "@/lib/services/firmAccess.service";
import { getAllServiceCenters } from "@/lib/services/firm.service";
import { applyTemplateToFirm, createPlan, getFirmEntitlements, listPlans, setFirmOverrides, setPlanArchived, updatePlan } from "@/lib/services/plan.service";
import { runMigration } from "../../../scripts/lic/migrate-r1-legacy";
import { getDb, resetAll } from "../../ws/helpers";

const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Raj", role: "masterAdmin" }, requestIp: null, source: "web" };

async function firm(name: string, extra: Record<string, unknown> = {}): Promise<ObjectId> {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name, type: "distributor", subscriptionTier: "basic", enableWhatsApp: true, ...extra })).insertedId;
}
const allOn = Object.fromEntries(MODULE_KEYS.map((key) => [key, true]));
const noLimits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
const lifecycle = { graceDays: 5, readOnlyDays: 30 };
const input = (key: string, limits: Record<string, number | null> = {}) => ({ key, name: key, modules: allOn, limits: { ...noLimits, ...limits }, lifecycle });
const auditCount = async () => (await getDb()).collection("entitlementAudit").countDocuments();
const headers = (values: Record<string, string>) => ({ headers: { get: (name: string) => values[name.toLowerCase()] ?? null } });

beforeEach(async () => {
    await resetAll();
    invalidateAll();
    vi.restoreAllMocks();
});

describe("M4: a change and its audit entry are one transaction", () => {
    const failAudit = () => vi.spyOn(audit, "recordAudit").mockRejectedValueOnce(new Error("audit insert failed"));

    it("setFirmOverrides: a failing audit insert leaves the firm unchanged", async () => {
        const id = await firm("A");
        await listPlans();
        failAudit();
        await expect(setFirmOverrides(id.toString(), { limits: { employees: 9 } }, ctx)).rejects.toThrow("audit insert failed");
        expect((await (await getDb()).collection("firms").findOne({ _id: id }))?.entitlements).toBeUndefined();
        expect(await auditCount()).toBe(0);
    });

    it("applyTemplateToFirm: a failing audit insert leaves the firm unchanged", async () => {
        const id = await firm("A");
        await listPlans();
        failAudit();
        await expect(applyTemplateToFirm(id.toString(), { templateKey: "legacy-advanced", clearOverrides: true }, ctx)).rejects.toThrow("audit insert failed");
        const doc = await (await getDb()).collection("firms").findOne({ _id: id });
        expect(doc?.plan).toBeUndefined();
        expect(await auditCount()).toBe(0);
    });

    it("updatePlan with propagation: a failure on the audit insert leaves the template and every firm unchanged", async () => {
        const plan = await createPlan(input("gold", { employees: 5 }), ctx);
        const ids = [await firm("A"), await firm("B")];
        for (const id of ids) await applyTemplateToFirm(id.toString(), { templateKey: "gold", clearOverrides: true }, ctx);
        const before = await auditCount();
        const versions = async () => (await (await getDb()).collection("firms").find({ _id: { $in: ids } }).toArray()).map((f) => [f.entitlements.version, f.entitlements.limits.employees]);
        const snapshot = await versions();
        failAudit();
        await expect(updatePlan(plan.id, { limits: { employees: 8 }, applyTo: "firms-on-template" }, ctx)).rejects.toThrow("audit insert failed");
        expect(await versions()).toEqual(snapshot);
        expect((await listPlans()).find((p) => p.key === "gold")?.limits.employees).toBe(5);
        expect(await auditCount()).toBe(before);
    });

    it("updatePlan: success writes the template, every firm and the entries together", async () => {
        const plan = await createPlan(input("gold", { employees: 5 }), ctx);
        const ids = [await firm("A"), await firm("B")];
        for (const id of ids) await applyTemplateToFirm(id.toString(), { templateKey: "gold", clearOverrides: true }, ctx);
        const result = await updatePlan(plan.id, { limits: { employees: 8 }, applyTo: "firms-on-template" }, ctx);
        expect(result.affectedFirms).toBe(2);
        const db = await getDb();
        expect(await db.collection("entitlementAudit").countDocuments({ action: "template.propagate" })).toBe(2);
        expect(await db.collection("entitlementAudit").countDocuments({ action: "template.update" })).toBe(1);
    });

    it("setPlanArchived and createPlan roll back with their entry", async () => {
        const plan = await createPlan(input("gold", { employees: 5 }), ctx);
        failAudit();
        await expect(setPlanArchived(plan.id, true, ctx)).rejects.toThrow("audit insert failed");
        expect((await listPlans()).find((p) => p.key === "gold")?.archived).toBe(false);
        failAudit();
        await expect(createPlan(input("silver"), ctx)).rejects.toThrow("audit insert failed");
        expect((await listPlans()).find((p) => p.key === "silver")).toBeUndefined();
    });

    it("setFirmExpiry: a failing audit insert leaves the expiry, the version and the users unchanged", async () => {
        const db = await getDb();
        const id = await firm("A", { subscriptionExpiryDate: new Date(Date.now() - 60 * 86_400_000), subscriptionStatus: "inactive" });
        const userId = (await db.collection("users").insertOne({ firmId: id, role: "employee", status: "inactive", name: "U" })).insertedId;
        await db.collection("firms").updateOne({ _id: id }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [userId] } } });
        const before = await db.collection("firms").findOne({ _id: id });
        await listPlans();
        failAudit();
        await expect(setFirmExpiry(id.toString(), { expiryDate: "2099-01-01", reactivateUserIds: [userId.toString()] }, ctx)).rejects.toThrow("audit insert failed");
        expect((await db.collection("users").findOne({ _id: userId }))?.status).toBe("inactive");
        const after = await db.collection("firms").findOne({ _id: id });
        expect(after?.subscriptionExpiryDate).toEqual(before?.subscriptionExpiryDate);
        expect(after?.legacyExpiryDeactivation).toBeDefined();
        expect(await auditCount()).toBe(0);
    });

    it("setFirmExpiry: success reactivates the listed users and records both entries", async () => {
        const db = await getDb();
        const id = await firm("A", { subscriptionExpiryDate: new Date(Date.now() - 60 * 86_400_000) });
        const userId = (await db.collection("users").insertOne({ firmId: id, role: "employee", status: "inactive", name: "U" })).insertedId;
        await db.collection("firms").updateOne({ _id: id }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [userId] } } });
        const result = await setFirmExpiry(id.toString(), { expiryDate: "2099-01-01", reactivateUserIds: [userId.toString()] }, ctx);
        expect(result.reactivated).toBe(1);
        expect((await db.collection("users").findOne({ _id: userId }))?.status).toBe("active");
        expect((await db.collection("entitlementAudit").find({}).toArray()).map((a) => a.action).sort()).toEqual(["expiry.set", "users.reactivate"]);
    });
});

describe("L1: audit ip", () => {
    it("uses the proxy-appended address, not the client-controlled first entry, and bounds its length", () => {
        expect(auditContextFrom(headers({ "x-forwarded-for": "6.6.6.6, 10.0.0.9" }), ctx.actor as never).requestIp).toBe("10.0.0.9");
        expect(auditContextFrom(headers({ "x-forwarded-for": "6.6.6.6, " + "9".repeat(300) }), ctx.actor as never).requestIp).toHaveLength(64);
        expect(auditContextFrom(headers({}), ctx.actor as never).requestIp).toBeNull();
    });
});

describe("L7: Legacy M18 follows the firm's own WhatsApp switch", () => {
    it("is not an override for a firm with WhatsApp off", async () => {
        const id = await firm("Off", { enableWhatsApp: false });
        const view = await getFirmEntitlements(id.toString());
        expect(view.modules["whatsapp-notifications"]).toBe(false);
        expect(view.overrides.modules).toEqual([]);
    });

    it("the migration stores no override for M18 and keeps the module off", async () => {
        const id = await firm("Off", { enableWhatsApp: false });
        const db = await getDb();
        await runMigration(db, { execute: true, now: new Date() });
        const stored = (await db.collection("firms").findOne({ _id: id }))?.entitlements;
        expect(stored.modules["whatsapp-notifications"]).toBe(false);
        expect(stored.overrides.modules).toEqual([]);
        expect((await getFirmEntitlements(id.toString())).overrides.modules).toEqual([]);
    });

    it("a template edit does not switch WhatsApp on for a Legacy firm that has it off", async () => {
        const id = await firm("Off", { enableWhatsApp: false });
        const legacy = (await listPlans()).find((p) => p.key === "legacy-basic")!;
        await updatePlan(legacy.id, { limits: { employees: 3 }, applyTo: "firms-on-template" }, ctx);
        const view = await getFirmEntitlements(id.toString());
        expect(view.modules["whatsapp-notifications"]).toBe(false);
        expect(view.overrides.modules).toEqual([]);
        expect((await (await getDb()).collection("firms").findOne({ _id: id }))?.enableWhatsApp).toBe(false);
    });
});

describe("L10", () => {
    it("listPlans does not write once the templates exist", async () => {
        await listPlans();
        const db = await getDb();
        const stamp = async () => (await db.collection("planTemplates").find({}).toArray()).map((t) => t.updatedAt.getTime());
        const first = await stamp();
        const spy = vi.spyOn(db.collection("planTemplates"), "bulkWrite");
        await listPlans();
        expect(await stamp()).toEqual(first);
        expect(spy).not.toHaveBeenCalled();
    });

    it("the service-center list does not show a service center inactive because its expiry passed", async () => {
        const db = await getDb();
        await db.collection("firms").insertOne({ name: "SC", type: "service-center", subscriptionExpiryDate: new Date(Date.now() - 90 * 86_400_000) });
        const centers = (await getAllServiceCenters()) as unknown as { name: string; subscriptionStatus: string }[];
        expect(centers.find((c) => c.name === "SC")?.subscriptionStatus).toBe("active");
    });
});
