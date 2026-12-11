// Review C1/C2 through the real guards: withAuth, limits and sessions on a single-firm install. The license decides; firm data
// the firm can edit never opens anything, and an error in the entitlement path denies instead of allowing.
import { ObjectId } from "mongodb";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firmCache, invalidateAll } from "@/lib/entitlements/cache";
import { withLimitSlot } from "@/lib/entitlements/limits";
import { setSetupCompleteCheck, withAuth } from "@/lib/handlers/api-handler";
import { getDb, resetAll } from "../../ws/helpers";
import { licenseState, setLicenseState } from "@/lib/license/state";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";

const auth = vi.hoisted(() => ({ token: {} as Record<string, unknown> }));
vi.mock("@/lib/services/auth.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/services/auth.service")>()),
    verifyJwtToken: async () => ({ ...auth.token }),
}));

const ok = async () => NextResponse.json({ ok: true });
let firmId: ObjectId;
let userId: ObjectId;
let restoreSetup: ReturnType<typeof setSetupCompleteCheck>;

async function seed(userFirm: ObjectId | null = null) {
    const db = await getDb();
    firmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: firmId, name: "Acme", type: "distributor" });
    userId = new ObjectId();
    await db.collection("users").insertOne({ _id: userId, role: "firmAdmin", status: "active", firmId: userFirm ?? firmId, name: "A", email: "a@acme.test", phone: "9800000001" });
    auth.token = { id: String(userId), role: "firmAdmin", iat: Math.floor(Date.now() / 1000) };
}

const call = (route = "/api/stock") =>
    withAuth(ok, ["firmAdmin"])(new NextRequest(`http://localhost${route}`, { headers: { cookie: "token=abc", host: "firm.test" } }), { params: Promise.resolve({}) });
const body = async (response: Response) => ({ status: response.status, ...((await response.json()) as Record<string, unknown>) });

beforeEach(async () => {
    await resetAll();
    process.env.SMARTCARE_EDITION = "single-firm";
    process.env.ENTITLEMENTS_ENFORCEMENT = "off";
    process.env.LIMITS_ENFORCEMENT = "off";
    restoreSetup = setSetupCompleteCheck(async () => true);
    useTestLicense({ modules: ["service-requests", "contacts", "products", "companies", "employees"], limits: { employees: 1 }, domains: ["firm.test"] });
    invalidateAll();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
    setSetupCompleteCheck(restoreSetup);
    releaseTestLicense();
    vi.restoreAllMocks();
    for (const name of ["SMARTCARE_EDITION", "ENTITLEMENTS_ENFORCEMENT", "LIMITS_ENFORCEMENT"]) delete process.env[name];
});

describe("withAuth, single-firm", () => {
    it("an unlicensed module is refused whatever the env says and whatever the firm document says", async () => {
        await seed();
        expect(await body(await call("/api/stock"))).toMatchObject({ status: 403, code: "FEATURE_DISABLED" });
        for (const edit of [{ "entitlements.limits": 1 }, { entitlements: "x" }, { entitlements: { modules: [] } }, { entitlements: { modules: { stock: true }, limits: [1] } }]) {
            await (await getDb()).collection("firms").updateOne({ _id: firmId }, { $set: edit });
            invalidateAll();
            expect(await body(await call("/api/stock"))).toMatchObject({ status: 403, code: "FEATURE_DISABLED" });
        }
    });

    it("a user whose firm has no document is refused, and so is a firm that is not the install's", async () => {
        await seed(new ObjectId());
        expect((await call("/api/stock")).status).toBeGreaterThanOrEqual(403);
        expect((await call("/api/contacts")).status).toBeGreaterThanOrEqual(403);
    });

    it("an error in the entitlement path denies (and is logged) instead of running the handler unchecked", async () => {
        await seed();
        invalidateAll();
        vi.spyOn(firmCache, "get").mockImplementation(() => {
            throw new Error("database is down");
        });
        const response = await call("/api/contacts");
        expect(response.status).toBeGreaterThanOrEqual(403);
        expect((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.some(([line]) => String(line).includes("[entitlements] error"))).toBe(true);
    });

    it("a session older than passwordChangedAt is ended; a newer one works", async () => {
        await seed();
        const now = Math.floor(Date.now() / 1000);
        await (await getDb()).collection("users").updateOne({ _id: userId }, { $set: { passwordChangedAt: new Date(now * 1000 + 5000) } });
        auth.token = { id: String(userId), role: "firmAdmin", iat: now - 100 };
        expect((await call("/api/contacts")).status).toBe(401);
        auth.token = { id: String(userId), role: "firmAdmin", iat: now + 10 };
        expect((await call("/api/contacts")).status).toBe(200);
    });
});

describe("limits, single-firm", () => {
    it("the license's employee limit holds with LIMITS_ENFORCEMENT=off and with a malformed firm limits field", async () => {
        await seed();
        const db = await getDb();
        await db.collection("users").insertOne({ role: "employee", firmId, status: "active", name: "E", email: "e@acme.test" });
        await db.collection("firms").updateOne({ _id: firmId }, { $set: { "entitlements.limits": 1 } });
        invalidateAll();
        await expect(withLimitSlot(String(firmId), "employees", 1, async () => "created")).rejects.toMatchObject({ code: "LIMIT_REACHED" });
    });

    it("a firm without a document cannot create anything (limit 0), not 'unlimited'", async () => {
        await seed();
        await expect(withLimitSlot(String(new ObjectId()), "employees", 1, async () => "created")).rejects.toMatchObject({ code: "LIMIT_REACHED" });
    });
});

describe("the owner can still export while the license is broken or locked (PRD Q11)", () => {
    const asRole = async (role: string) => {
        await (await getDb()).collection("users").updateOne({ _id: userId }, { $set: { role } });
        auth.token = { id: String(userId), role, iat: Math.floor(Date.now() / 1000) };
    };
    const exportsList = () =>
        withAuth(ok, ["owner", "firmAdmin"])(new NextRequest("http://localhost/api/firm-admin/exports", { headers: { cookie: "token=abc", host: "firm.test" } }), { params: Promise.resolve({}) });

    it("no valid license: the owner reaches the export, the firm admin and everything else stay blocked", async () => {
        await seed();
        setLicenseState({ kind: "unlicensed", reason: "MISSING", rejected: [], checkedAt: new Date() });
        await asRole("owner");
        expect((await exportsList()).status).toBe(200);
        expect((await call("/api/stock")).status).toBe(503);
        await asRole("firmAdmin");
        expect((await exportsList()).status).toBe(503);
    });

    it("wrong-domain lockout: the owner reaches the export; the firm admin and other routes are blocked", async () => {
        await seed();
        const state = licenseState();
        if (state.kind !== "active") throw new Error("expected an active test license");
        setLicenseState({ ...state, problem: { code: "WRONG_DOMAIN" }, problemSince: new Date(Date.now() - 10 * 86_400_000) });
        invalidateAll();
        await asRole("owner");
        expect((await exportsList()).status).toBe(200);
        expect((await call("/api/contacts")).status).toBe(403);
        await asRole("firmAdmin");
        expect((await exportsList()).status).toBe(403);
    });

    it("a token without iat is refused once passwordChangedAt is set", async () => {
        await seed();
        await (await getDb()).collection("users").updateOne({ _id: userId }, { $set: { passwordChangedAt: new Date(Date.now() - 3600_000) } });
        auth.token = { id: String(userId), role: "firmAdmin" };
        expect((await call("/api/contacts")).status).toBe(401);
    });
});
