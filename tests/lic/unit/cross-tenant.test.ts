import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getMyServiceRequests } from "@/lib/services/customer.service";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import { setFirmExpiryFromInstant } from "@/lib/services/firmAccess.service";
import { applyTemplateToFirm, setFirmOverrides } from "@/lib/services/plan.service";
import { createPreServiceRequest } from "@/lib/services/preServiceRequest.service";
import { getServiceRequestByRma, listPublicFirms } from "@/lib/services/public.service";
import { acceptProductForService, findServiceRequestBySerialNumber, getIncomingChallans, getServiceCenterRequests, updateServiceCenterItemStatus } from "@/lib/services/serviceCenter.service";
import { getDb, resetAll } from "../../ws/helpers";

const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Raj", role: "masterAdmin" }, requestIp: null, source: "web" };
const DAY = 86_400_000;
const PHONE = "9876543210";

interface FirmCase {
    id: ObjectId;
    rma: string;
    requestId: ObjectId;
}

/** A firm with one RMA of the customer (phone PHONE) whose single item sits on a challan to the service center. */
async function seedFirm(name: string, expiryDaysAgo: number | null = null): Promise<FirmCase> {
    const db = await getDb();
    const firm = (await db.collection("firms").insertOne({
        name, type: "distributor", subscriptionTier: "basic", enableWhatsApp: true, subscriptionStatus: "active",
        ...(expiryDaysAgo === null ? {} : { subscriptionExpiryDate: new Date(Date.now() - expiryDaysAgo * DAY) }),
    })).insertedId;
    const contactId = (await db.collection("contacts").insertOne({ firmId: firm, name: "Cust", phone: PHONE })).insertedId;
    const scContactId = (await db.collection("service_contacts").insertOne({ firmId: firm, name: "SC", phone: "9000000001" })).insertedId;
    const rma = `2026-${name.replace(/\W/g, "").toUpperCase().padEnd(6, "X").slice(0, 6)}`;
    const requestId = (await db.collection("serviceRequests").insertOne({
        firmId: firm, contactId, rmaCode: rma, status: "open", createdAt: new Date(), updatedAt: new Date(),
        servicedProducts: [{ productName: "P", model: "M", items: [{ serialNumber: `SN-${name}`, status: "received", problemDescription: "x" }] }],
    })).insertedId;
    await db.collection("transportChallans").insertOne({
        firmId: firm, serviceCenterId: scContactId, challanNumber: `CH-${name}`, status: "sent", createdAt: new Date(),
        items: [{ serviceRequestId: requestId, serialNumber: `SN-${name}` }],
    });
    return { id: firm, rma, requestId };
}

async function seedUsers() {
    const db = await getDb();
    const customer = (await db.collection("users").insertOne({ role: "customer", phone: PHONE, name: "Cust", status: "active" })).insertedId;
    const center = (await db.collection("users").insertOne({ role: "service-center", phone: "9000000001", name: "SC", status: "active" })).insertedId;
    return { customer: customer.toString(), center: center.toString() };
}

const rmaCodes = async (customer: string) => (await getMyServiceRequests(customer)).map((r) => r.rmaCode).sort();
async function rejection(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error("expected a rejection");
}

const NEUTRAL = "This firm is not accepting this request right now.";

let open: FirmCase, portalOff: FirmCase, blocked: FirmCase, readOnly: FirmCase, trackingOff: FirmCase, scOff: FirmCase;
let users: { customer: string; center: string };

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    await resetAll();
    invalidateAll();
    users = await seedUsers();
    open = await seedFirm("Open");
    portalOff = await seedFirm("Portal");
    blocked = await seedFirm("Blocked", 60);
    readOnly = await seedFirm("ReadOnly", 10);
    trackingOff = await seedFirm("Track");
    scOff = await seedFirm("ScOff");
    await setFirmOverrides(portalOff.id.toString(), { modules: { "customer-portal": false } }, ctx);
    await setFirmOverrides(trackingOff.id.toString(), { modules: { "public-tracking": false } }, ctx);
    await setFirmOverrides(scOff.id.toString(), { modules: { "service-centers": false, "transport-challans": false } }, ctx);
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    delete process.env.LIMITS_ENFORCEMENT;
    vi.restoreAllMocks();
});

describe("customers", () => {
    it("see RMAs only of firms with the customer portal on that are not blocked", async () => {
        expect(await rmaCodes(users.customer)).toEqual([open.rma, readOnly.rma, trackingOff.rma, scOff.rma].sort());
    });

    it("pre-RMA creation is refused for a portal-off, a blocked and a read-only firm, allowed for an open one", async () => {
        const err = await rejection(createPreServiceRequest({ servicedProducts: [] }, portalOff.id.toString(), users.customer));
        expect(err).toMatchObject({ status: 403, message: NEUTRAL, extra: {} });
        // Blocked, read-only and portal-off look the same to a customer: nothing says why.
        expect(await rejection(createPreServiceRequest({ servicedProducts: [] }, blocked.id.toString(), users.customer))).toMatchObject({ status: 403, message: NEUTRAL, extra: {} });
        expect(await rejection(createPreServiceRequest({ servicedProducts: [] }, readOnly.id.toString(), users.customer))).toMatchObject({ status: 403, message: NEUTRAL, extra: {} });
        expect((await createPreServiceRequest({ servicedProducts: [] }, open.id.toString(), users.customer)).preRmaCode).toMatch(/^PRE-/);
        expect(await (await getDb()).collection("preServiceRequests").countDocuments()).toBe(1);
    });

    it("the public firm list has only portal-on, non-blocked firms", async () => {
        const names = (await listPublicFirms()).map((f) => f.name).sort();
        expect(names).toEqual(["ReadOnly", "Track", "Open", "ScOff"].sort());
    });
});

describe("public tracking", () => {
    it("tracks an open and a read-only firm", async () => {
        expect(await getServiceRequestByRma(open.rma)).toMatchObject({ rmaCode: open.rma });
        expect(await getServiceRequestByRma(readOnly.rma)).toMatchObject({ rmaCode: readOnly.rma });
    });

    it("a blocked firm and a tracking-off firm answer exactly like an unknown code", async () => {
        const unknown = await getServiceRequestByRma("2026-NOSUCH");
        expect(unknown).toBeNull();
        expect(await getServiceRequestByRma(blocked.rma)).toEqual(unknown);
        expect(await getServiceRequestByRma(trackingOff.rma)).toEqual(unknown);
    });
});

describe("service centers", () => {
    it("see items only of firms with service centers on that are not blocked", async () => {
        await acceptProductForService(open.requestId.toString(), "SN-Open", users.center);
        const db = await getDb();
        await db.collection("serviceRequests").updateMany({}, { $set: { "servicedProducts.0.items.0.acceptedByServiceCenterId": new ObjectId(users.center) } });
        expect((await getServiceCenterRequests(users.center)).map((r) => r.rmaCode).sort()).toEqual([open.rma, portalOff.rma, readOnly.rma, trackingOff.rma].sort());
        expect((await getIncomingChallans(users.center)).map((c) => (c as { challanNumber?: string }).challanNumber).sort()).toEqual(["CH-Open", "CH-Portal", "CH-ReadOnly", "CH-Track"]);
        expect(await findServiceRequestBySerialNumber("SN-Blocked", users.center)).toBeNull();
        expect(await findServiceRequestBySerialNumber("SN-ScOff", users.center)).toBeNull();
        expect(await findServiceRequestBySerialNumber("SN-Open", users.center)).toMatchObject({ rmaCode: open.rma });
    });

    it("writes are refused for read-only, blocked and module-off firms, and allowed for an open one", async () => {
        expect(await rejection(acceptProductForService(readOnly.requestId.toString(), "SN-ReadOnly", users.center))).toMatchObject({ status: 403, message: NEUTRAL, extra: {} });
        expect(await rejection(updateServiceCenterItemStatus(blocked.requestId.toString(), "SN-Blocked", users.center, "in_for_service", {}))).toMatchObject({ status: 403, message: NEUTRAL, extra: {} });
        expect(await rejection(acceptProductForService(scOff.requestId.toString(), "SN-ScOff", users.center))).toMatchObject({ status: 403, message: NEUTRAL, extra: {} });
        expect(await acceptProductForService(open.requestId.toString(), "SN-Open", users.center)).toBe(true);
        const refused = await (await getDb()).collection("serviceRequests").findOne({ _id: readOnly.requestId });
        expect(refused?.serviceCenterStatusUpdates).toBeUndefined();
    });

    it("a stranger without a claim still gets 404, not a plan refusal", async () => {
        const stranger = (await (await getDb()).collection("users").insertOne({ role: "service-center", phone: "9111111111", status: "active" })).insertedId.toString();
        expect(await rejection(acceptProductForService(readOnly.requestId.toString(), "SN-ReadOnly", stranger))).toMatchObject({ status: 404 });
    });

    it("a service-center organisation has no expiry or plan: it resolves free and active", async () => {
        const db = await getDb();
        const org = (await db.collection("firms").insertOne({ name: "SC Org", type: "service-center", subscriptionExpiryDate: new Date(Date.now() - 400 * DAY) })).insertedId;
        const { getEntitlements } = await import("@/lib/entitlements/resolver");
        expect((await getEntitlements(org.toString())).access).toEqual({ state: "active" });
    });
});

describe("rollout modes and Legacy", () => {
    it("shadow mode logs would-deny and serves as today", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        process.env.LIMITS_ENFORCEMENT = "shadow"; // the lifecycle follows its own switch (default on)
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(await rmaCodes(users.customer)).toHaveLength(6);
        expect(await getServiceRequestByRma(blocked.rma)).toMatchObject({ rmaCode: blocked.rma });
        expect((await listPublicFirms()).length).toBe(6);
        expect((await createPreServiceRequest({ servicedProducts: [] }, portalOff.id.toString(), users.customer)).preRmaCode).toBeTruthy();
        expect(await acceptProductForService(readOnly.requestId.toString(), "SN-ReadOnly", users.center)).toBe(true);
        const lines = warn.mock.calls.map((call) => String(call[0]));
        expect(lines.some((line) => line.includes("would-deny code=FEATURE_DISABLED") && line.includes("route=customer/service-requests"))).toBe(true);
        expect(lines.some((line) => line.includes("would-deny code=ACCESS_BLOCKED") && line.includes("route=public/service-requests/[rma]"))).toBe(true);
    });

    it("off mode checks nothing", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        process.env.LIMITS_ENFORCEMENT = "off";
        expect(await rmaCodes(users.customer)).toHaveLength(6);
        expect(await getServiceRequestByRma(trackingOff.rma)).toMatchObject({ rmaCode: trackingOff.rma });
    });

    it("with the lifecycle switch on (the default) a blocked firm stays hidden even while module checks are in shadow", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        expect(await rmaCodes(users.customer)).toHaveLength(5);
    });

    it("with Legacy (everything on) nothing is hidden or refused", async () => {
        for (const firm of [portalOff, trackingOff, scOff]) await applyTemplateToFirm(firm.id.toString(), { templateKey: "legacy-basic", clearOverrides: true }, ctx);
        for (const firm of [blocked, readOnly]) await setFirmExpiryFromInstant(firm.id.toString(), new Date(Date.now() + 30 * DAY), ctx);
        expect(await rmaCodes(users.customer)).toHaveLength(6);
        expect(await getServiceRequestByRma(trackingOff.rma)).toMatchObject({ rmaCode: trackingOff.rma });
        expect(await getServiceRequestByRma(blocked.rma)).toMatchObject({ rmaCode: blocked.rma });
        expect((await listPublicFirms()).length).toBe(6);
        expect(await acceptProductForService(scOff.requestId.toString(), "SN-ScOff", users.center)).toBe(true);
    });
});
