import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: {} as Record<string, unknown>, token: {} as Record<string, unknown>, entCalls: 0 }));

vi.mock("@/lib/mongodb", () => ({
    connectToDatabase: async () => ({ db: { collection: () => ({ findOne: async () => state.user }) } }),
}));
vi.mock("@/lib/services/auth.service", () => ({ verifyJwtToken: async () => ({ ...state.token }) }));
vi.mock("@/lib/entitlements/resolver", () => ({
    getEntitlements: async () => {
        state.entCalls++;
        // SaaS keeps the fail-open "Firm not found." path; a single-firm install has a licensed firm (an unknown firm is blocked, see single-firm-fail-closed.test.ts).
        if (process.env.SMARTCARE_EDITION !== "single-firm") throw new Error("Firm not found.");
        return { edition: "single-firm", version: "1.1", access: { state: "active" }, modules: new Proxy({}, { get: () => true }), limits: {} };
    },
}));

import { edition, EDITION, isSaas, isSingleFirm } from "@/lib/edition";
import { setSetupCompleteCheck, withAuth } from "@/lib/handlers/api-handler";
import { hostBindingRefusal, resetHostProblems } from "@/lib/handlers/host-binding";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";
import { licenseState, setLicenseState, stopLicenseMonitor, type LicenseState } from "@/lib/license/state";
import { ROUTE_TABLE } from "@/lib/modules/routes";

const FIRM = String(new ObjectId());
const ok = async () => NextResponse.json({ ok: true });
const call = (handler: ReturnType<typeof withAuth>, path: string, method = "GET") =>
    handler(new NextRequest(`http://localhost${path}`, { method, headers: { cookie: "token=abc" } }), { params: Promise.resolve({}) });

function signIn(role: string) {
    const id = new ObjectId();
    state.user = { _id: id, role, status: "active", firmId: role === "masterAdmin" ? null : new ObjectId(FIRM) };
    state.token = { id: String(id), role };
}

const unlicensed: LicenseState = { kind: "unlicensed", reason: "BAD_SIGNATURE", rejected: [], checkedAt: new Date() };
let restoreSetup: ReturnType<typeof setSetupCompleteCheck>;

beforeEach(() => {
    delete process.env.SMARTCARE_EDITION;
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    state.entCalls = 0;
    signIn("firmAdmin");
    restoreSetup = setSetupCompleteCheck(async () => true);
});
afterEach(() => {
    delete process.env.SMARTCARE_EDITION;
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    setSetupCompleteCheck(restoreSetup);
    stopLicenseMonitor();
    vi.restoreAllMocks();
});

const singleFirm = () => {
    process.env.SMARTCARE_EDITION = "single-firm";
};

describe("lib/edition", () => {
    it("defaults to saas; only the exact value single-firm switches it", () => {
        expect(EDITION).toBe("saas");
        expect([edition(), isSaas(), isSingleFirm()]).toEqual(["saas", true, false]);
        process.env.SMARTCARE_EDITION = "bogus";
        expect(edition()).toBe("saas");
        singleFirm();
        expect([edition(), isSaas(), isSingleFirm()]).toEqual(["single-firm", false, true]);
    });
});

describe("edition masks (both rollout modes: the edition is a build fact)", () => {
    it.each(["off", "shadow", "on"])("single-firm: every SaaS-only rule answers 404 EDITION_NOT_AVAILABLE (ENTITLEMENTS_ENFORCEMENT=%s)", async (mode) => {
        process.env.ENTITLEMENTS_ENFORCEMENT = mode;
        singleFirm();
        const saasOnly = ROUTE_TABLE.filter((rule) => !rule.editions.includes("single-firm"));
        expect(saasOnly.length).toBeGreaterThan(4);
        for (const rule of saasOnly) {
            const path = rule.pattern.replace("/**", "/x").replace("*", "x");
            const response = await call(withAuth(ok, ["firmAdmin"]), path, rule.methods?.[0] ?? "GET");
            expect([rule.pattern, response.status]).toEqual([rule.pattern, 404]);
            expect((await response.json()).code).toBe("EDITION_NOT_AVAILABLE");
        }
    });

    it("SaaS: every single-firm-only rule answers 404, and a SaaS route is untouched", async () => {
        const sfOnly = ROUTE_TABLE.filter((rule) => !rule.editions.includes("saas"));
        expect(sfOnly.map((rule) => rule.pattern)).toEqual(expect.arrayContaining(["/api/setup/**", "/api/license/**", "/api/firm-admin/service-center-accounts"]));
        for (const rule of sfOnly) {
            const response = await call(withAuth(ok, ["firmAdmin"]), rule.pattern.replace("/**", "/x"), "GET");
            expect([rule.pattern, response.status]).toEqual([rule.pattern, 404]);
        }
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
    });

    it("a route in both editions works in both", async () => {
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
        singleFirm();
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
    });
});

describe("edition role mask and owner", () => {
    it("single-firm: a masterAdmin cannot authenticate, even on a route that allows the role", async () => {
        singleFirm();
        signIn("masterAdmin");
        const response = await call(withAuth(ok, ["masterAdmin"]), "/api/me/anything");
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: "Account not available" });
    });

    it("SaaS: a masterAdmin works as before, and an owner (which SaaS does not have) is refused", async () => {
        signIn("masterAdmin");
        expect((await call(withAuth(ok, ["masterAdmin"]), "/api/me/anything")).status).toBe(200);
        signIn("owner");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(401);
    });

    it("owner passes wherever firmAdmin does, and not where firmAdmin is not allowed", async () => {
        singleFirm();
        signIn("owner");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
        expect((await call(withAuth(ok, ["firmAdmin", "employee"]), "/api/stock")).status).toBe(200);
        expect((await call(withAuth(ok, ["employee"]), "/api/stock")).status).toBe(403);
        expect((await call(withAuth(ok, ["owner"]), "/api/stock")).status).toBe(200);
        signIn("firmAdmin");
        expect((await call(withAuth(ok, ["owner"]), "/api/stock")).status).toBe(403);
    });

    it("the owner is firm-bound: its firm's entitlements are looked up", async () => {
        singleFirm();
        signIn("owner");
        await call(withAuth(ok, ["firmAdmin"]), "/api/stock");
        expect(state.entCalls).toBe(1);
    });
});

describe("SETUP_REQUIRED (P2.3.1 step 5b)", () => {
    it("single-firm and not set up: every API except setup, instance and health answers 503", async () => {
        singleFirm();
        setSetupCompleteCheck(async () => false);
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/stock");
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ code: "SETUP_REQUIRED" });
        for (const path of ["/api/setup/state", "/api/instance", "/api/health"]) {
            expect([path, (await call(withAuth(ok, ["firmAdmin"]), path)).status]).toEqual([path, 200]);
        }
    });

    it("single-firm and set up: requests go through", async () => {
        singleFirm();
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
    });

    it("SaaS: the gate is inert and the check is never asked", async () => {
        const check = vi.fn(async () => false);
        setSetupCompleteCheck(check);
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
        expect(check).not.toHaveBeenCalled();
    });

    it("a check that throws is logged and the request is refused (fails closed)", async () => {
        singleFirm();
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        setSetupCompleteCheck(async () => {
            throw new Error("db down");
        });
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/stock");
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ code: "SETUP_REQUIRED" });
        expect(error).toHaveBeenCalled();
    });
});

describe("LICENSE_INVALID (P2.3.1 step 5b)", () => {
    beforeEach(() => {
        singleFirm();
        setLicenseState(unlicensed);
    });

    it("an unlicensed install refuses with 503; the reason is shown to the owner and firm admin only", async () => {
        signIn("employee");
        const employee = await call(withAuth(ok, ["employee"]), "/api/stock");
        expect(employee.status).toBe(503);
        expect(await employee.json()).toEqual({ error: "License problem. Please contact your administrator.", code: "LICENSE_INVALID" });
        signIn("firmAdmin");
        expect(await (await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).json()).toMatchObject({ code: "LICENSE_INVALID", reason: "BAD_SIGNATURE" });
        signIn("owner");
        expect(await (await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).json()).toMatchObject({ reason: "BAD_SIGNATURE" });
    });

    it("the owner can still reach /api/license* and /api/auth/*; nobody else can", async () => {
        signIn("owner");
        for (const path of ["/api/license", "/api/license/recover", "/api/auth/logout"]) {
            expect([path, (await call(withAuth(ok, ["firmAdmin"]), path)).status]).toEqual([path, 200]);
        }
        signIn("firmAdmin");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/license")).status).toBe(503);
    });

    it("instance and health stay open", async () => {
        signIn("employee");
        expect((await call(withAuth(ok, ["employee"]), "/api/instance")).status).toBe(200);
        expect((await call(withAuth(ok, ["employee"]), "/api/health")).status).toBe(200);
    });

    it("an active license, a pending first check, and SaaS are not refused", async () => {
        stopLicenseMonitor();
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
        setLicenseState(unlicensed);
        delete process.env.SMARTCARE_EDITION;
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
    });
});

describe("mustChangePassword (T-174)", () => {
    beforeEach(() => {
        state.user = { ...state.user, mustChangePassword: true };
    });

    it("refuses every API with PASSWORD_CHANGE_REQUIRED except the password change, sign-out and instance state", async () => {
        const refused = await call(withAuth(ok, ["firmAdmin"]), "/api/stock");
        expect(refused.status).toBe(403);
        expect(await refused.json()).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });
        for (const [path, method] of [["/api/profile/update", "PUT"], ["/api/auth/logout", "POST"], ["/api/instance", "GET"]] as const) {
            expect([path, (await call(withAuth(ok, ["firmAdmin"]), path, method)).status]).toEqual([path, 200]);
        }
    });

    it("applies to every role, in both editions, and not to a master-override session", async () => {
        signIn("employee");
        state.user = { ...state.user, mustChangePassword: true };
        expect((await call(withAuth(ok, ["employee"]), "/api/stock")).status).toBe(403);
        state.token = { ...state.token, masterOverride: true };
        expect((await call(withAuth(ok, ["employee"]), "/api/stock")).status).toBe(200);
    });

    it("an account without the flag is untouched", async () => {
        signIn("firmAdmin");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
    });
});

describe("/api/owner/**", () => {
    it("is single-firm only: 404 in SaaS, reachable by the owner only in single-firm", async () => {
        signIn("firmAdmin");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/owner/admins")).status).toBe(404);
        singleFirm();
        signIn("owner");
        expect((await call(withAuth(ok, ["owner"]), "/api/owner/admins")).status).toBe(200);
        signIn("firmAdmin");
        expect((await call(withAuth(ok, ["owner"]), "/api/owner/admins")).status).toBe(403);
    });
});

describe("GUARD-R2: per-request host binding (P2.10.4)", () => {
    const DAY = 86_400_000;
    const callOn = (host: string, path = "/api/stock") =>
        withAuth(ok, ["firmAdmin"])(new NextRequest(`http://localhost${path}`, { headers: { cookie: "token=abc", host } }), { params: Promise.resolve({}) });

    beforeEach(() => {
        singleFirm();
        useTestLicense({ domains: ["firm.test"] });
        resetHostProblems();
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2027-03-01T10:00:00Z"));
    });
    afterEach(() => {
        vi.useRealTimers();
        releaseTestLicense();
        delete process.env.TRUSTED_HOST_HEADER;
    });

    it("a licensed host and loopback pass", async () => {
        for (const host of ["firm.test", "FIRM.test:443", "localhost:3000", "127.0.0.1"]) {
            expect([host, (await callOn(host)).status]).toEqual([host, 200]);
        }
    });

    it("a wrong host gets the warning window (let through), then 503 LICENSE_INVALID WRONG_DOMAIN", async () => {
        expect((await callOn("evil.test")).status).toBe(200);
        vi.setSystemTime(new Date(Date.now() + 6 * DAY));
        expect((await callOn("evil.test")).status).toBe(200);
        vi.setSystemTime(new Date(Date.now() + 2 * DAY));
        const locked = await callOn("evil.test");
        expect(locked.status).toBe(503);
        expect(await locked.json()).toMatchObject({ code: "LICENSE_INVALID", reason: "WRONG_DOMAIN" });
        expect((await callOn("firm.test")).status).toBe(200);
    });

    it("the reason is hidden from non-admins", async () => {
        await callOn("evil.test");
        vi.setSystemTime(new Date(Date.now() + 8 * DAY));
        signIn("employee");
        const response = await withAuth(ok, ["employee"])(new NextRequest("http://localhost/api/stock", { headers: { cookie: "token=abc", host: "evil.test" } }), { params: Promise.resolve({}) });
        expect(await response.json()).toEqual({ error: "License problem. Please contact your administrator.", code: "LICENSE_INVALID" });
    });

    it("instance, health and setup stay reachable, and so does the owner's license page", async () => {
        await callOn("evil.test");
        vi.setSystemTime(new Date(Date.now() + 30 * DAY));
        for (const path of ["/api/instance", "/api/health", "/api/setup/state"]) {
            expect([path, (await callOn("evil.test", path)).status]).toEqual([path, 200]);
        }
        expect((await callOn("evil.test", "/api/license")).status).toBe(503);
        signIn("owner");
        expect((await callOn("evil.test", "/api/license")).status).toBe(200);
        expect((await callOn("evil.test", "/api/stock")).status).toBe(503);
    });

    it("TRUSTED_HOST_HEADER names the header used behind a proxy", async () => {
        process.env.TRUSTED_HOST_HEADER = "x-forwarded-host";
        const through = (forwarded: string) =>
            withAuth(ok, ["firmAdmin"])(new NextRequest("http://localhost/api/stock", { headers: { cookie: "token=abc", host: "internal:3000", "x-forwarded-host": forwarded } }), { params: Promise.resolve({}) });
        await through("evil.test");
        vi.setSystemTime(new Date(Date.now() + 8 * DAY));
        expect((await through("evil.test")).status).toBe(503);
        expect((await through("firm.test")).status).toBe(200);
    });

    it("a WRONG_DOMAIN already recorded at boot keeps its own start date: a request is locked at once when it is past the window", async () => {
        const state = licenseState();
        if (state.kind !== "active") throw new Error("test license expected");
        setLicenseState({ ...state, problem: { code: "WRONG_DOMAIN" }, problemSince: new Date(Date.now() - 10 * DAY) });
        expect((await callOn("evil.test")).status).toBe(503);
        setLicenseState({ ...state, problem: { code: "WRONG_DOMAIN" }, problemSince: new Date(Date.now() - 2 * DAY) });
        expect((await callOn("evil.test")).status).toBe(200);
    });

    it("SaaS and an unlicensed install are not affected by this check", async () => {
        delete process.env.SMARTCARE_EDITION;
        expect((await callOn("evil.test")).status).toBe(200);
        singleFirm();
        releaseTestLicense();
        stopLicenseMonitor();
        expect(hostBindingRefusal(new Headers({ host: "evil.test" }), "/api/stock", "firmAdmin")).toBeNull();
    });
});
