import { readFileSync } from "node:fs";
import { join } from "node:path";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { isEntitlementError } from "@/lib/entitlements/errors";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import { endOfDayInZone, getFirmAccess, renewFirm, setFirmExpiryFromInstant } from "@/lib/services/firmAccess.service";
import { getAllFirms, updateFirmSubscriptionDetails } from "@/lib/services/firm.service";
import { handleLogin } from "@/lib/services/login.service";
import { getFirmEntitlements, setFirmOverrides } from "@/lib/services/plan.service";
import { getDb, resetAll } from "../../ws/helpers";

const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Raj", role: "masterAdmin" }, requestIp: null, source: "web" };
const root = join(__dirname, "../../..");
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const dayString = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);

let passwordHash: string;

async function seedFirm(expiry: Date | null, extra: Record<string, unknown> = {}) {
    const db = await getDb();
    const { insertedId } = await db.collection("firms").insertOne({
        name: `Firm ${new ObjectId()}`, type: "distributor", subscriptionTier: "basic", enableWhatsApp: true,
        ...(expiry ? { subscriptionExpiryDate: expiry } : {}), ...extra,
    });
    return insertedId;
}

async function seedUser(firmId: ObjectId | null, role: string, extra: Record<string, unknown> = {}) {
    const db = await getDb();
    const { insertedId } = await db.collection("users").insertOne({
        name: `${role} ${new ObjectId()}`, email: `${new ObjectId()}@t.test`, phone: `9${Math.floor(Math.random() * 1e9)}`.padEnd(10, "0"),
        password: passwordHash, role, status: "active", firmId, ...extra,
    });
    return (await db.collection("users").findOne({ _id: insertedId }))!;
}

const usersSnapshot = async () => (await getDb()).collection("users").find({}).sort({ _id: 1 }).toArray();

async function rejection(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error("expected a rejection");
}

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    passwordHash ??= await bcrypt.hash("pw-123456", 4);
    await resetAll();
    invalidateAll();
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
});

describe("login lifecycle", () => {
    it("active firm: signs in, no grace flag, response carries entitlements", async () => {
        const firm = await seedFirm(new Date(Date.now() + 30 * DAY));
        const admin = await seedUser(firm, "firmAdmin");
        const result = (await handleLogin(admin.email, "pw-123456")) as { user: Record<string, unknown>; entitlements?: Record<string, unknown> };
        expect(result.user.isGracePeriod).toBe(false);
        expect(result.entitlements).toMatchObject({ edition: "saas", access: { state: "active" }, plan: { templateKey: "legacy-basic" } });
        expect(typeof result.entitlements?.version).toBe("string");
    });

    it("grace and read-only sign in and set the grace flag; nothing is written", async () => {
        const graceFirm = await seedFirm(daysAgo(2));
        const roFirm = await seedFirm(daysAgo(10));
        const graceAdmin = await seedUser(graceFirm, "firmAdmin");
        const roAdmin = await seedUser(roFirm, "firmAdmin");
        const db = await getDb();
        const firmsBefore = await db.collection("firms").find({}).sort({ _id: 1 }).toArray();
        const usersBefore = await usersSnapshot();

        const grace = (await handleLogin(graceAdmin.email, "pw-123456")) as unknown as { user: Record<string, unknown>; entitlements: { access: Record<string, string> } };
        const readOnly = (await handleLogin(roAdmin.email, "pw-123456")) as unknown as { user: Record<string, unknown>; entitlements: { access: Record<string, string> } };
        expect(grace.user).toMatchObject({ isGracePeriod: true, gracePeriodEndDate: grace.entitlements.access.graceEndsOn });
        expect(grace.entitlements.access.state).toBe("grace");
        expect(readOnly.user).toMatchObject({ isGracePeriod: true, gracePeriodEndDate: readOnly.entitlements.access.readOnlyEndsOn });
        expect(readOnly.entitlements.access.state).toBe("readOnly");
        expect(await db.collection("firms").find({}).sort({ _id: 1 }).toArray()).toEqual(firmsBefore);
        expect(await usersSnapshot()).toEqual(usersBefore);
    });

    it("blocked firm: 403 ACCESS_BLOCKED, and no user or firm is changed", async () => {
        const firm = await seedFirm(daysAgo(60));
        const admin = await seedUser(firm, "firmAdmin");
        await seedUser(firm, "employee");
        const db = await getDb();
        const firmBefore = await db.collection("firms").findOne({ _id: firm });
        const usersBefore = await usersSnapshot();
        const err = await rejection(handleLogin(admin.email, "pw-123456"));
        expect(isEntitlementError(err)).toBe(true);
        expect(err).toMatchObject({ status: 403, code: "ACCESS_BLOCKED" });
        expect(await db.collection("firms").findOne({ _id: firm })).toEqual(firmBefore);
        expect(await usersSnapshot()).toEqual(usersBefore);
    });

    it("master password override signs in to a blocked firm (lifecycle skipped, no grace flag)", async () => {
        const firm = await seedFirm(daysAgo(60));
        const admin = await seedUser(firm, "firmAdmin");
        await seedUser(null, "masterAdmin", { password: await bcrypt.hash("master-pw-1", 4) });
        const result = (await handleLogin(admin.email, "master-pw-1")) as { user: Record<string, unknown> };
        expect(result.user).toMatchObject({ masterOverride: true, isGracePeriod: false });
    });

    it("mobile client with mobile-app off is refused with FEATURE_DISABLED; web still works", async () => {
        const firm = await seedFirm(null);
        const admin = await seedUser(firm, "firmAdmin");
        await setFirmOverrides(firm.toString(), { modules: { "mobile-app": false } }, ctx);
        const err = await rejection(handleLogin(admin.email, "pw-123456", undefined, { mobileClient: true }));
        expect(err).toMatchObject({ status: 403, code: "FEATURE_DISABLED", extra: { module: "mobile-app" } });
        expect(await handleLogin(admin.email, "pw-123456")).toHaveProperty("token");
    });

    it("employee sign-in is refused when the employees module is off; the firm admin is not", async () => {
        const firm = await seedFirm(null);
        const admin = await seedUser(firm, "firmAdmin");
        const employee = await seedUser(firm, "employee");
        await setFirmOverrides(firm.toString(), { modules: { employees: false } }, ctx);
        expect(await rejection(handleLogin(employee.email, "pw-123456"))).toMatchObject({ code: "FEATURE_DISABLED", extra: { module: "employees" } });
        expect(await handleLogin(admin.email, "pw-123456")).toHaveProperty("token");
    });

    it("shadow mode logs a module refusal but lets the user in; blocked is still refused", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        const firm = await seedFirm(null);
        const admin = await seedUser(firm, "firmAdmin");
        await setFirmOverrides(firm.toString(), { modules: { "mobile-app": false } }, ctx);
        expect(await handleLogin(admin.email, "pw-123456", undefined, { mobileClient: true })).toHaveProperty("token");
        const blockedFirm = await seedFirm(daysAgo(60));
        const blockedAdmin = await seedUser(blockedFirm, "firmAdmin");
        expect(await rejection(handleLogin(blockedAdmin.email, "pw-123456"))).toMatchObject({ code: "ACCESS_BLOCKED" });
    });

    it("a master admin or a user without a firm signs in with no entitlements block", async () => {
        const master = await seedUser(null, "masterAdmin");
        const result = (await handleLogin(master.email, "pw-123456")) as { entitlements?: unknown };
        expect(result.entitlements).toBeUndefined();
    });
});

describe("renewal: PUT …/access", () => {
    it("stores the end of the day in IST and returns the state", async () => {
        expect(endOfDayInZone("2026-12-31", "Asia/Kolkata").toISOString()).toBe("2026-12-31T18:29:59.999Z");
        const firm = await seedFirm(daysAgo(60), { subscriptionStatus: "inactive" });
        const future = dayString(new Date(Date.now() + 40 * DAY));
        const result = await renewFirm(firm.toString(), { expiryDate: future, note: "Paid" }, ctx);
        expect(result).toMatchObject({ access: { state: "active", expiresOn: future }, reactivated: 0 });
        const doc = await (await getDb()).collection("firms").findOne({ _id: firm });
        expect(doc?.subscriptionStatus).toBe("active");
        expect(dayString(doc?.subscriptionExpiryDate)).toBe(future);
        const audit = await (await getDb()).collection("entitlementAudit").find({ firmId: firm, action: "expiry.set" }).toArray();
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ item: "subscriptionExpiryDate", after: future, note: "Paid", actor: ctx.actor });
    });

    it("null clears the expiry; bad dates and unknown fields are 400", async () => {
        const firm = await seedFirm(daysAgo(1));
        expect((await renewFirm(firm.toString(), { expiryDate: null }, ctx)).access).toEqual({ state: "active" });
        for (const body of [{ expiryDate: "2026-13-40" }, { expiryDate: "tomorrow" }, {}, { expiryDate: null, extra: 1 }]) {
            expect(await rejection(renewFirm(firm.toString(), body, ctx))).toMatchObject({ status: 400 });
        }
        expect(await rejection(renewFirm(new ObjectId().toString(), { expiryDate: null }, ctx))).toMatchObject({ status: 404 });
    });

    it("renewal changes no user: a user a firm admin deactivated stays inactive", async () => {
        const firm = await seedFirm(daysAgo(60));
        await seedUser(firm, "firmAdmin");
        await seedUser(firm, "employee", { status: "inactive" });
        await seedUser(firm, "employee");
        const before = await usersSnapshot();
        await renewFirm(firm.toString(), { expiryDate: dayString(new Date(Date.now() + 30 * DAY)) }, ctx);
        expect(await usersSnapshot()).toEqual(before);
    });

    it("reactivates exactly the ticked users from legacyExpiryDeactivation and clears the field", async () => {
        const firm = await seedFirm(daysAgo(60));
        const db = await getDb();
        const u1 = await seedUser(firm, "employee", { status: "inactive" });
        const u2 = await seedUser(firm, "employee", { status: "inactive" });
        const byAdmin = await seedUser(firm, "employee", { status: "inactive" });
        await db.collection("firms").updateOne({ _id: firm }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [u1._id, u2._id] } } });

        const listing = await getFirmAccess(firm.toString());
        expect(listing.legacyExpiryDeactivation?.users.map((u) => u.id).sort()).toEqual([u1._id.toString(), u2._id.toString()].sort());

        const result = await renewFirm(firm.toString(), { expiryDate: dayString(new Date(Date.now() + 30 * DAY)), reactivateUserIds: [u1._id.toString()] }, ctx);
        expect(result.reactivated).toBe(1);
        const status = async (id: ObjectId) => (await db.collection("users").findOne({ _id: id }))?.status;
        expect([await status(u1._id), await status(u2._id), await status(byAdmin._id)]).toEqual(["active", "inactive", "inactive"]);
        expect((await db.collection("firms").findOne({ _id: firm }))?.legacyExpiryDeactivation).toBeUndefined();
        expect(await db.collection("entitlementAudit").countDocuments({ firmId: firm, action: "users.reactivate" })).toBe(1);
    });

    it("refuses ids that are not on the list (400) and changes nothing", async () => {
        const firm = await seedFirm(daysAgo(60));
        const db = await getDb();
        const listed = await seedUser(firm, "employee", { status: "inactive" });
        const byAdmin = await seedUser(firm, "employee", { status: "inactive" });
        await db.collection("firms").updateOne({ _id: firm }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [listed._id] } } });
        const before = await usersSnapshot();
        const firmBefore = await db.collection("firms").findOne({ _id: firm });
        const body = { expiryDate: dayString(new Date(Date.now() + 30 * DAY)), reactivateUserIds: [byAdmin._id.toString()] };
        expect(await rejection(renewFirm(firm.toString(), body, ctx))).toMatchObject({ status: 400 });
        expect(await usersSnapshot()).toEqual(before);
        expect(await db.collection("firms").findOne({ _id: firm })).toEqual(firmBefore);
        // A firm with no list at all refuses any id too.
        const plain = await seedFirm(daysAgo(60));
        expect(await rejection(renewFirm(plain.toString(), { ...body }, ctx))).toMatchObject({ status: 400 });
    });

    it("bumps the entitlements version for a firm that has one, and leaves other firms alone", async () => {
        const a = await seedFirm(daysAgo(1));
        const b = await seedFirm(daysAgo(1));
        await setFirmOverrides(a.toString(), { limits: { products: 5 } }, ctx);
        const bBefore = await (await getDb()).collection("firms").findOne({ _id: b });
        await setFirmExpiryFromInstant(a.toString(), new Date(Date.now() + 30 * DAY), ctx, "Payment");
        expect((await getFirmEntitlements(a.toString())).version).toBe(2);
        expect(await (await getDb()).collection("firms").findOne({ _id: b })).toEqual(bBefore);
        // A lazy Legacy firm is not given a partial entitlements document.
        await setFirmExpiryFromInstant(b.toString(), new Date(Date.now() + 30 * DAY), ctx);
        expect((await (await getDb()).collection("firms").findOne({ _id: b }))?.entitlements).toBeUndefined();
    });
});

describe("legacy PUT …/subscription adapter", () => {
    it("a body with only accessibleTallyCollections changes only that", async () => {
        const firm = await seedFirm(daysAgo(1), { accessibleTallyCollections: ["old"] });
        const db = await getDb();
        const before = await db.collection("firms").findOne({ _id: firm });
        const users = await usersSnapshot();
        await updateFirmSubscriptionDetails(firm.toString(), { accessibleTallyCollections: ["a", "b"] }, ctx);
        expect(await db.collection("firms").findOne({ _id: firm })).toEqual({ ...before, accessibleTallyCollections: ["a", "b"] });
        expect(await db.collection("entitlementAudit").countDocuments({})).toBe(0);
        expect(await usersSnapshot()).toEqual(users);
    });

    it("enableWhatsApp equal to the current value creates no override; a different value does", async () => {
        const firm = await seedFirm(null, { enableWhatsApp: false });
        await updateFirmSubscriptionDetails(firm.toString(), { enableWhatsApp: false }, ctx);
        expect((await (await getDb()).collection("firms").findOne({ _id: firm }))?.entitlements).toBeUndefined();
        await updateFirmSubscriptionDetails(firm.toString(), { enableWhatsApp: true }, ctx);
        const view = await getFirmEntitlements(firm.toString());
        expect(view.modules["whatsapp-notifications"]).toBe(true);
        expect(view.overrides.modules).toEqual([]);
        await updateFirmSubscriptionDetails(firm.toString(), { enableWhatsApp: false }, ctx);
        const off = await getFirmEntitlements(firm.toString());
        expect(off.modules["whatsapp-notifications"]).toBe(false);
        expect(off.overrides.modules).toEqual([]);
    });

    it("the tier switches Legacy templates and is ignored on any other plan", async () => {
        const firm = await seedFirm(null);
        await updateFirmSubscriptionDetails(firm.toString(), { subscriptionTier: "advanced" }, ctx);
        const advanced = await getFirmEntitlements(firm.toString());
        expect(advanced.plan.templateKey).toBe("legacy-advanced");
        expect(advanced.limits).toMatchObject({ monthlyServiceRequests: 200, employees: null });

        const other = await seedFirm(null);
        const { applyTemplateToFirm } = await import("@/lib/services/plan.service");
        await applyTemplateToFirm(other.toString(), { templateKey: "pro", clearOverrides: true }, ctx);
        await updateFirmSubscriptionDetails(other.toString(), { subscriptionTier: "advanced" }, ctx);
        expect((await getFirmEntitlements(other.toString())).plan.templateKey).toBe("pro");
    });

    it("expiry follows the access path and an omitted expiry is left alone; no user changes", async () => {
        const firm = await seedFirm(daysAgo(60));
        await seedUser(firm, "employee", { status: "inactive" });
        const users = await usersSnapshot();
        await updateFirmSubscriptionDetails(firm.toString(), { subscriptionTier: "basic" }, ctx);
        expect((await getFirmEntitlements(firm.toString())).access.state).toBe("blocked");
        await updateFirmSubscriptionDetails(firm.toString(), { subscriptionExpiryDate: new Date(Date.now() + 20 * DAY), enableWhatsApp: true, subscriptionTier: "advanced" }, ctx);
        expect((await getFirmEntitlements(firm.toString())).access.state).toBe("active");
        expect(await usersSnapshot()).toEqual(users);
        expect(await (await getDb()).collection("entitlementAudit").countDocuments({ action: "expiry.set" })).toBe(1);
    });
});

describe("firm list status", () => {
    it("uses the lifecycle: only a blocked firm shows as inactive", async () => {
        const [active, grace, readOnly, blocked] = [await seedFirm(null), await seedFirm(daysAgo(2)), await seedFirm(daysAgo(10)), await seedFirm(daysAgo(60))];
        const status = Object.fromEntries((await getAllFirms()).map((f) => [f.id, f.subscriptionStatus]));
        expect([active, grace, readOnly, blocked].map((id) => status[id.toString()])).toEqual(["active", "active", "active", "inactive"]);
    });
});

describe("no user-status writes in login, expiry, renewal, subscription or transactions", () => {
    const read = (file: string) => readFileSync(join(root, file), "utf8");
    const userWrite = /collection(?:<[^>]*>)?\(\s*['"]users['"]\s*\)\s*\.(updateOne|updateMany|replaceOne|findOneAndUpdate|bulkWrite|deleteOne|deleteMany)/;

    it("login, subscription, access and transactions code has no users write", () => {
        for (const file of [
            "lib/services/login.service.ts",
            "app/api/auth/login/route.ts",
            "app/api/auth/login-otp/verify/route.ts",
            "app/api/master-admin/firms/[id]/subscription/route.ts",
            "app/api/master-admin/firms/[id]/access/route.ts",
            "app/api/master-admin/transactions/route.ts",
        ]) expect(read(file), file).not.toMatch(userWrite);
        expect(read("lib/services/login.service.ts")).not.toMatch(/status:\s*'inactive'/);
    });

    it("updateFirmSubscriptionDetails has no users write", () => {
        const source = read("lib/services/firm.service.ts");
        const start = source.indexOf("export async function updateFirmSubscriptionDetails");
        const body = source.slice(start, source.indexOf("\nexport async function", start + 10));
        expect(body).not.toMatch(/['"]users['"]/);
    });

    it("the only users write in the renewal service is the listed, inactive-only reactivation", () => {
        const source = read("lib/services/firmAccess.service.ts");
        const writes = [...source.matchAll(new RegExp(userWrite.source, "g"))];
        expect(writes).toHaveLength(1);
        expect(source).toContain('updateMany({ _id: { $in: ids }, firmId, status: "inactive" }, { $set: { status: "active" } }, { session })');
    });

    it("the transactions route extends the expiry through the audited renewal path", () => {
        const source = read("app/api/master-admin/transactions/route.ts");
        expect(source).toContain("setFirmExpiryFromInstant");
        expect(source).not.toMatch(/subscriptionExpiryDate:\s*newExpiryDate/);
    });
});
