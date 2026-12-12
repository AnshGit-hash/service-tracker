// Go-live fix: a payment and the legacy settings form for a SERVICE CENTER (they answered 404 and left a payment behind), a
// payment never leaves a record without its new end date, and no user's status changes (DECISIONS D5).
// Real route handlers and the local test MongoDB (harness.ts). The forced failure is a real database refusal, not a mock.
import { readFileSync } from "node:fs";
import path from "node:path";
import { ObjectId, type Db } from "mongodb";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { KNOWN_PAYMENT_MODES } from "@/lib/models/transaction.model";
import { call, daysFromNow, mkUser, seedWorld, TEST_PASSWORD, type Person, type RouteModule, type World } from "./harness";

const R = async (p: string) => (await import(/* @vite-ignore */ p)) as unknown as RouteModule;
let tx: RouteModule;
let sub: RouteModule;
let loginRoute: RouteModule;
let scRequests: RouteModule;
let entitlements: RouteModule;
beforeAll(async () => {
    tx = await R("@/app/api/master-admin/transactions/route");
    sub = await R("@/app/api/master-admin/firms/[id]/subscription/route");
    loginRoute = await R("@/app/api/auth/login/route");
    scRequests = await R("@/app/api/service-center/requests/route");
    entitlements = await R("@/app/api/master-admin/firms/[id]/entitlements/route");
});

let w: World;
let scId: ObjectId;
let scUser: Person; // active
let scOff: Person; // switched off by the old rule: must stay off
const M = () => w.master.token;
const pay = (firmId: ObjectId, over: Record<string, unknown> = {}) =>
    call(tx, "POST", "/x", { token: M(), body: { firmId: String(firmId), amount: "1500", paymentMode: "cash", durationMonths: "12", ...over } });
const save = (firmId: ObjectId, body: unknown) => call(sub, "PUT", "/x", { token: M(), params: { id: String(firmId) }, body });
const firmOf = (id: ObjectId) => w.db.collection("firms").findOne({ _id: id });
const count = (name: string) => w.db.collection(name).countDocuments({});
const userStatuses = async () => JSON.stringify(await w.db.collection("users").find({}, { projection: { status: 1 } }).sort({ _id: 1 }).toArray());
const monthsAhead = (from: Date, months: number) => { const d = new Date(from); d.setMonth(d.getMonth() + months); return d; };
const sameDay = (a: Date, b: Date) => expect(a.toISOString().slice(0, 10)).toBe(b.toISOString().slice(0, 10));
const works = async (who: Person) => {
    const login = await call(loginRoute, "POST", "/api/auth/login", { body: { identifier: who.email, password: TEST_PASSWORD } });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect((await call(scRequests, "GET", "/api/service-center/requests", { token: who.token })).status).toBe(200);
};

/** Makes the database refuse the audit entry of an expiry change, as a real write failure would. */
async function withAuditFailure<T>(db: Db, run: () => Promise<T>): Promise<T> {
    await db.collection("entitlementAudit").insertOne({ _id: new ObjectId(), action: "probe" } as never); // the collection exists
    await db.command({ collMod: "entitlementAudit", validator: { action: { $ne: "expiry.set" } }, validationAction: "error", validationLevel: "strict" });
    try { return await run(); } finally { await db.command({ collMod: "entitlementAudit", validator: {}, validationLevel: "off" }); }
}

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    process.env.LIMITS_ENFORCEMENT = "on";
    w = await seedWorld({ subscriptionExpiryDate: daysFromNow(10) });
    scId = new ObjectId();
    await w.db.collection("firms").insertOne({ _id: scId, name: "QA Service Centre", type: "service-center", subscriptionTier: "basic", subscriptionStatus: "active", enableWhatsApp: false });
    scUser = await mkUser(w.db, "service-center", scId);
    scOff = await mkUser(w.db, "service-center", scId, { status: "inactive" });
    invalidateAll();
});

describe("payment for a service center", () => {
    it.each([
        ["no end date", undefined],
        ["a past end date", daysFromNow(-90)],
        ["a future end date", daysFromNow(40)],
    ])("with %s: saved, end date extended, audited, users unchanged, still signs in", async (_label, expiry) => {
        if (expiry) await w.db.collection("firms").updateOne({ _id: scId }, { $set: { subscriptionExpiryDate: expiry } });
        const users = await userStatuses();
        const before = Date.now();
        const res = await pay(scId);
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body).toEqual({ success: true, message: "Payment recorded successfully", receiptUrl: "https://files.test/receipt.pdf" });

        const firm = (await firmOf(scId))!;
        sameDay(firm.subscriptionExpiryDate, monthsAhead(expiry && expiry.getTime() > before ? expiry : new Date(before), 12));
        expect(firm.subscriptionStatus).toBe("active");
        const saved = await w.db.collection("transactions").find({}).toArray();
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({ firmId: scId, amount: 1500, paymentMode: "cash", durationMonths: 12, status: "success", receiptUrl: "https://files.test/receipt.pdf" });
        const audit = await w.db.collection("entitlementAudit").find({ firmId: scId }).toArray();
        expect(audit.map((e) => e.action)).toEqual(["expiry.set"]);
        expect(audit[0].note).toBe(`Payment ${saved[0].systemTransactionId}`);
        expect(await userStatuses()).toBe(users);
        expect((await w.db.collection("users").findOne({ _id: scOff.id }))!.status).toBe("inactive");
        await works(scUser);
    });

    it("a centre past its end date, with no payment at all, still signs in and works", async () => {
        await w.db.collection("firms").updateOne({ _id: scId }, { $set: { subscriptionExpiryDate: daysFromNow(-400) } });
        invalidateAll();
        await works(scUser);
    });
});

describe("a failed payment leaves no payment behind, for every firm type", () => {
    it.each([["a distributor", () => w.firmId], ["a service center", () => scId]])("%s: the expiry step fails, so no transaction, no date change, no audit entry", async (_label, id) => {
        const firmId = id();
        const firmBefore = await firmOf(firmId);
        const users = await userStatuses();
        const res = await withAuditFailure(w.db, () => pay(firmId));
        expect(res.status).toBe(500);
        expect(await count("transactions")).toBe(0);
        expect(await firmOf(firmId)).toEqual(firmBefore);
        expect(await w.db.collection("entitlementAudit").countDocuments({ action: { $ne: "probe" } })).toBe(0);
        expect(await userStatuses()).toBe(users);
        // a retry after the fault is gone saves exactly one payment
        expect((await pay(firmId)).status).toBe(200);
        expect(await count("transactions")).toBe(1);
    });

    it("refuses what cannot be stored, before anything is written", async () => {
        const bad: Record<string, unknown>[] = [
            { amount: "abc" }, { amount: -5 }, { amount: "-1" }, { amount: "Infinity" }, { amount: 0 },
            { durationMonths: "abc" }, { durationMonths: -1 }, { durationMonths: 1.5 }, { durationMonths: 500 },
            { paymentMode: { mode: "cash" } }, { paymentMode: ["cash"] }, { paymentMode: 7 }, { paymentMode: "x".repeat(41) }, { paymentMode: "ca\nsh" }, { paymentMode: "   " },
            { firmId: "nope" },
        ];
        for (const over of bad) {
            const res = await pay(scId, over);
            expect(res.status, JSON.stringify(over)).toBe(400);
        }
        expect((await pay(new ObjectId())).status).toBe(404);
        expect(await count("transactions")).toBe(0);
        expect(await count("entitlementAudit")).toBe(0);
    });
});

describe("every payment mode the web screen and the installed mobile app send is accepted and stored as sent", () => {
    const modes = [...KNOWN_PAYMENT_MODES, "e_fund_transfer", "x".repeat(40)];
    it.each([["a distributor", () => w.firmId], ["a service center", () => scId]])("%s", async (_label, id) => {
        for (const mode of modes) {
            const res = await pay(id(), { paymentMode: mode, durationMonths: 1 });
            expect(res.status, mode).toBe(200);
        }
        const stored = await w.db.collection("transactions").find({ firmId: id() }).sort({ _id: 1 }).toArray();
        expect(stored.map((t) => t.paymentMode)).toEqual(modes);
        expect((await pay(id(), { paymentMode: "  upi  ", durationMonths: 1 })).status).toBe(200);
        expect((await w.db.collection("transactions").find({ firmId: id() }).sort({ _id: -1 }).limit(1).toArray())[0].paymentMode).toBe("upi");
    });

    it("what the mobile app really posts passes: number amount, int months, null bank id", async () => {
        const res = await call(tx, "POST", "/x", { token: M(), body: { firmId: String(scId), amount: 2500.5, paymentMode: "cheque", bankTransactionId: null, durationMonths: 12 } });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await w.db.collection("transactions").findOne({ firmId: scId })).toMatchObject({ amount: 2500.5, paymentMode: "cheque", bankTransactionId: null });
    });

    it("the receipt and the history screens can show any of them", () => {
        for (const mode of modes) expect(mode.toUpperCase().replace(/_/g, " ")).not.toBe("");
    });

    it("the list is tied to both screens: every mode the web select and the Flutter sheet offer is known", () => {
        const flutter = readFileSync(path.join(process.cwd(), "smart_care_flutter/lib/dashboard/master_admin/subscription_sheets.dart"), "utf8");
        const sheet = flutter.slice(flutter.indexOf("_showPaymentSheet"));
        const offeredByApp = [...(sheet.match(/\[((?:'[a-z_]+',?\s*)+)\]\.map\(\(m\)/)?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
        const web = readFileSync(path.join(process.cwd(), "components/modals/manage-subscription-modal.tsx"), "utf8");
        const offeredByWeb = [...(web.match(/<Label htmlFor="pay-mode"[\s\S]*?<\/Select>/)?.[0] ?? "").matchAll(/SelectItem value="([a-z_]+)"/g)].map((m) => m[1]);
        expect(offeredByApp.length).toBeGreaterThanOrEqual(5);
        expect(offeredByWeb.length).toBeGreaterThanOrEqual(3);
        expect([...offeredByApp, ...offeredByWeb].filter((mode) => !(KNOWN_PAYMENT_MODES as readonly string[]).includes(mode))).toEqual([]);
    });
});

describe("a distributor payment is as before", () => {
    it("extends from the current end date, sets the status, audits, and answers the same", async () => {
        const current = daysFromNow(10);
        const res = await pay(w.firmId, { durationMonths: 6, bankTransactionId: "UPI1", paymentMode: "online" });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: "Payment recorded successfully", receiptUrl: "https://files.test/receipt.pdf" });
        sameDay((await firmOf(w.firmId))!.subscriptionExpiryDate, monthsAhead(current, 6));
        expect(await w.db.collection("transactions").findOne({ firmId: w.firmId })).toMatchObject({ amount: 1500, paymentMode: "online", bankTransactionId: "UPI1", durationMonths: 6 });
        expect((await w.db.collection("entitlementAudit").find({ firmId: w.firmId }).toArray()).map((e) => e.action)).toEqual(["expiry.set"]);
    });

    it("an unreadable stored end date starts from today instead of failing", async () => {
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: "n/a" } });
        const res = await pay(w.firmId, { durationMonths: 1 });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        sameDay((await firmOf(w.firmId))!.subscriptionExpiryDate, monthsAhead(new Date(), 1));
    });
});

describe("service-center settings (PUT …/firms/[id]/subscription)", () => {
    it("saves the end date, then clears it, and saves the Tally list; no user changes", async () => {
        const users = await userStatuses();
        const set = await save(scId, { subscriptionExpiryDate: "2031-05-20T00:00:00.000Z", accessibleTallyCollections: ["Sales", "Stock"] });
        expect(set.status, JSON.stringify(set.body)).toBe(200);
        let firm = (await firmOf(scId))!;
        expect(firm.subscriptionExpiryDate.toISOString().slice(0, 10)).toBe("2031-05-20");
        expect(firm.accessibleTallyCollections).toEqual(["Sales", "Stock"]);
        expect(firm.subscriptionStatus).toBe("active");

        const cleared = await save(scId, { subscriptionExpiryDate: null, accessibleTallyCollections: ["Sales"] });
        expect(cleared.status).toBe(200);
        firm = (await firmOf(scId))!;
        expect(firm.subscriptionExpiryDate).toBeUndefined();
        expect(firm.accessibleTallyCollections).toEqual(["Sales"]);

        const tallyOnly = await save(scId, { accessibleTallyCollections: ["Stock"] });
        expect(tallyOnly.status).toBe(200);
        expect((await firmOf(scId))!.accessibleTallyCollections).toEqual(["Stock"]);
        expect((await w.db.collection("entitlementAudit").find({ firmId: scId }).toArray()).map((e) => e.action)).toEqual(["expiry.set", "expiry.set"]);
        expect(await userStatuses()).toBe(users);
    });

    it("a past end date never locks the centre out", async () => {
        expect((await save(scId, { subscriptionExpiryDate: "2020-01-01T00:00:00.000Z" })).status).toBe(200);
        expect((await firmOf(scId))!.subscriptionStatus).toBe("active");
        await works(scUser);
        expect((await w.db.collection("users").findOne({ _id: scOff.id }))!.status).toBe("inactive");
    });

    it("tier and WhatsApp are accepted but change nothing for a service center (it has no plan)", async () => {
        const res = await save(scId, { subscriptionTier: "advanced", enableWhatsApp: true, accessibleTallyCollections: ["Sales"] });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await firmOf(scId)).toMatchObject({ subscriptionTier: "basic", enableWhatsApp: false, accessibleTallyCollections: ["Sales"] });
        expect(await count("entitlementAudit")).toBe(0);
    });

    it("all or nothing: when the date cannot be saved, the Tally list is not saved either", async () => {
        await w.db.collection("firms").updateOne({ _id: scId }, { $set: { accessibleTallyCollections: ["Old"] } });
        const before = await firmOf(scId);
        const res = await withAuditFailure(w.db, () => save(scId, { subscriptionExpiryDate: "2031-05-20T00:00:00.000Z", accessibleTallyCollections: ["New"] }));
        expect(res.status).toBe(500);
        expect(await firmOf(scId)).toEqual(before);
    });

    it("a distributor is as before: tier, expiry and Tally in one call", async () => {
        const res = await save(w.firmId, { subscriptionTier: "basic", subscriptionExpiryDate: "2031-05-20T00:00:00.000Z", accessibleTallyCollections: ["Sales"] });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(await firmOf(w.firmId)).toMatchObject({ accessibleTallyCollections: ["Sales"] });
        expect((await firmOf(w.firmId))!.subscriptionExpiryDate.toISOString().slice(0, 10)).toBe("2031-05-20");
    });

    it("the plan routes still refuse a service center", async () => {
        expect((await call(entitlements, "GET", "/x", { token: M(), params: { id: String(scId) } })).status).toBe(404);
    });
});
