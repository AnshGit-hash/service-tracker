import { NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
    user: {} as Record<string, unknown>,
    token: {} as Record<string, unknown>,
    ent: null as unknown,
    entError: null as Error | null,
    entCalls: 0,
}));

vi.mock("@/lib/mongodb", () => ({
    connectToDatabase: async () => ({ db: { collection: () => ({ findOne: async () => state.user }) } }),
}));
vi.mock("@/lib/services/auth.service", () => ({ verifyJwtToken: async () => ({ ...state.token }) }));
vi.mock("@/lib/entitlements/resolver", () => ({
    getEntitlements: async () => {
        state.entCalls++;
        if (state.entError) throw state.entError;
        return state.ent;
    },
}));

import { withAuth } from "@/lib/handlers/api-handler";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { evaluateGuard } from "@/lib/entitlements/guard";
import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";

const FIRM = String(new ObjectId());

function makeEnt(over: { off?: ModuleKey[]; state?: EffectiveEntitlements["access"]["state"]; version?: string } = {}): EffectiveEntitlements {
    return {
        edition: "saas",
        firmId: FIRM,
        version: over.version ?? "3.1",
        source: "plan",
        modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, !over.off?.includes(key)])) as Record<ModuleKey, boolean>,
        limits: { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null },
        access: { state: over.state ?? "active", readOnlyEndsOn: "2027-01-09" },
        setupNeeded: [],
        branding: { firmName: "Acme", logoUrl: null, poweredBy: true },
    };
}

describe("evaluateGuard (P2.3.1 order)", () => {
    const base = { method: "GET" };
    it("lets an active firm with the module on through", () => {
        expect(evaluateGuard({ ent: makeEnt(), requirement: "stock", ...base })).toBeNull();
    });

    it("blocked refuses everything, even core routes; masterOverride skips it", () => {
        const ent = makeEnt({ state: "blocked" });
        expect(evaluateGuard({ ent, requirement: null, ...base })?.code).toBe("ACCESS_BLOCKED");
        expect(evaluateGuard({ ent, requirement: "stock", method: "POST" })?.status).toBe(403);
        expect(evaluateGuard({ ent, requirement: "stock", ...base, masterOverride: true })).toBeNull();
    });

    it("module off = FEATURE_DISABLED naming the module; any-of names its first member and passes with one on", () => {
        expect(evaluateGuard({ ent: makeEnt({ off: ["stock"] }), requirement: "stock", ...base })?.toBody()).toMatchObject({ code: "FEATURE_DISABLED", module: "stock" });
        const anyOf = { anyOf: ["installation", "service-requests"] as ModuleKey[] };
        expect(evaluateGuard({ ent: makeEnt({ off: ["installation"] }), requirement: anyOf, ...base })).toBeNull();
        expect(evaluateGuard({ ent: makeEnt({ off: ["installation", "service-requests"] }), requirement: anyOf, ...base })?.toBody()).toMatchObject({ module: "installation" });
    });

    it("enforces login roles: employee, engineer and branch manager need employees, engineers and branches", () => {
        expect(evaluateGuard({ ent: makeEnt({ off: ["employees"] }), role: "employee", requirement: null, ...base })?.toBody()).toMatchObject({ module: "employees" });
        expect(evaluateGuard({ ent: makeEnt({ off: ["engineers"] }), role: "engineer", requirement: null, ...base })?.toBody()).toMatchObject({ module: "engineers" });
        expect(evaluateGuard({ ent: makeEnt({ off: ["branches"] }), role: "branchManager", requirement: null, ...base })?.toBody()).toMatchObject({ module: "branches" });
        expect(evaluateGuard({ ent: makeEnt({ off: ["employees"] }), role: "firmAdmin", requirement: null, ...base })).toBeNull();
    });

    it("refuses a mobile client when mobile-app is off", () => {
        const ent = makeEnt({ off: ["mobile-app"] });
        expect(evaluateGuard({ ent, requirement: null, mobileClient: true, ...base })?.toBody()).toMatchObject({ module: "mobile-app" });
        expect(evaluateGuard({ ent, requirement: null, mobileClient: false, ...base })).toBeNull();
    });

    it("read-only refuses writes unless readOnlySafe, never GET; masterOverride skips it", () => {
        const ent = makeEnt({ state: "readOnly" });
        expect(evaluateGuard({ ent, requirement: "stock", method: "GET" })).toBeNull();
        expect(evaluateGuard({ ent, requirement: "stock", method: "HEAD" })).toBeNull();
        expect(evaluateGuard({ ent, requirement: "stock", method: "POST" })?.toBody()).toMatchObject({ code: "ACCESS_READ_ONLY", readOnlyEndsOn: "2027-01-09" });
        expect(evaluateGuard({ ent, requirement: null, method: "PATCH", readOnlySafe: true })).toBeNull();
        expect(evaluateGuard({ ent, requirement: "stock", method: "DELETE", masterOverride: true })).toBeNull();
    });

    it("a masterOverride session still gets FEATURE_DISABLED (modules apply)", () => {
        expect(evaluateGuard({ ent: makeEnt({ off: ["stock"] }), requirement: "stock", ...base, masterOverride: true })?.code).toBe("FEATURE_DISABLED");
    });

    it("grace is fully allowed; exempt routes are never refused", () => {
        expect(evaluateGuard({ ent: makeEnt({ state: "grace" }), requirement: "stock", method: "POST" })).toBeNull();
        expect(evaluateGuard({ ent: makeEnt({ state: "blocked", off: ["employees"] }), role: "employee", requirement: null, method: "POST", exempt: true })).toBeNull();
    });

    it("reports blocked before module-off before read-only", () => {
        expect(evaluateGuard({ ent: makeEnt({ state: "blocked", off: ["stock"] }), requirement: "stock", ...base })?.code).toBe("ACCESS_BLOCKED");
        expect(evaluateGuard({ ent: makeEnt({ state: "readOnly", off: ["stock"] }), requirement: "stock", method: "POST" })?.code).toBe("FEATURE_DISABLED");
    });
});

const ok = async () => NextResponse.json({ ok: true });
const call = (handler: ReturnType<typeof withAuth>, path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    handler(new NextRequest(`http://localhost${path}`, { method: init.method ?? "GET", headers: { cookie: "token=abc", ...init.headers } }), { params: Promise.resolve({}) });

function signIn(role: string, extra: Record<string, unknown> = {}, userExtra: Record<string, unknown> = {}) {
    const id = new ObjectId();
    state.user = { _id: id, role, status: "active", firmId: new ObjectId(FIRM), ...userExtra };
    state.token = { id: String(id), role, ...extra };
}

describe("withAuth step 6 (enforcement mode on)", () => {
    beforeEach(() => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        state.ent = makeEnt();
        state.entError = null;
        state.entCalls = 0;
    });
    afterEach(() => {
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        delete process.env.LIMITS_ENFORCEMENT;
        vi.restoreAllMocks();
    });

    it("passes an allowed request and stamps X-SC-Entitlements-Version with entitlements.version", async () => {
        signIn("firmAdmin");
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/stock");
        expect(response.status).toBe(200);
        expect(response.headers.get("X-SC-Entitlements-Version")).toBe("3.1");
        expect(state.entCalls).toBe(1);
    });

    it("returns 403 FEATURE_DISABLED for an off module and stamps the header on the refusal", async () => {
        signIn("firmAdmin");
        state.ent = makeEnt({ off: ["transport-challans"] });
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/firm-admin/transport-challans");
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({
            error: "This feature is not available for your organization. Please contact your administrator.",
            code: "FEATURE_DISABLED",
            module: "transport-challans",
        });
        expect(response.headers.get("X-SC-Entitlements-Version")).toBe("3.1");
    });

    it("reports FEATURE_DISABLED before the employee-permission error", async () => {
        signIn("employee", {}, { permissions: ["contacts"] });
        state.ent = makeEnt({ off: ["tally-billing"] });
        const response = await call(withAuth(ok, ["firmAdmin", "employee"], "tally-billing"), "/api/tally/billing-data");
        expect((await response.json()).code).toBe("FEATURE_DISABLED");
    });

    it("still returns the old permission error when the module is on", async () => {
        signIn("employee", {}, { permissions: ["contacts"] });
        const response = await call(withAuth(ok, ["firmAdmin", "employee"], "tally-billing"), "/api/tally/billing-data");
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: "Access denied. You do not have permission for this module." });
    });

    it("refuses a Bearer request when mobile-app is off, but not the same request by cookie", async () => {
        signIn("firmAdmin");
        state.ent = makeEnt({ off: ["mobile-app"] });
        const handler = withAuth(ok, ["firmAdmin"]);
        const bearer = await call(handler, "/api/stock", { headers: { cookie: "", Authorization: "Bearer abc" } });
        expect((await bearer.json()).module).toBe("mobile-app");
        expect((await call(handler, "/api/stock")).status).toBe(200);
    });

    it("refuses writes in read-only and allows reads and readOnlySafe routes", async () => {
        signIn("firmAdmin");
        state.ent = makeEnt({ state: "readOnly" });
        const write = await call(withAuth(ok, ["firmAdmin"]), "/api/firm-admin/contacts", { method: "POST" });
        expect(write.status).toBe(403);
        expect((await write.json()).code).toBe("ACCESS_READ_ONLY");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/firm-admin/contacts")).status).toBe(200);
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/notifications/read-all", { method: "POST" })).status).toBe(200);
    });

    it("blocks everything for a blocked firm except /api/me/**, and a master override session passes", async () => {
        signIn("firmAdmin");
        state.ent = makeEnt({ state: "blocked" });
        const blocked = await call(withAuth(ok, ["firmAdmin"]), "/api/firm-admin/contacts");
        expect((await blocked.json()).code).toBe("ACCESS_BLOCKED");
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/me/entitlements")).status).toBe(200);
        signIn("firmAdmin", { masterOverride: true });
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/firm-admin/contacts")).status).toBe(200);
    });

    it("never gates masterAdmin, customers or service centers and does no entitlement lookup for them", async () => {
        for (const role of ["masterAdmin", "customer", "service-center"]) {
            signIn(role, {}, { firmId: null });
            const response = await call(withAuth(ok, [role as never]), "/api/master-admin/firms");
            expect(response.status).toBe(200);
            expect(response.headers.get("X-SC-Entitlements-Version")).toBe("0.1");
        }
        expect(state.entCalls).toBe(0);
    });

    it("keeps today's behaviour when the user's firm is missing", async () => {
        signIn("firmAdmin");
        state.entError = new Error("Firm not found.");
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/stock");
        expect(response.status).toBe(200);
    });

    it("fails open on other lookup failures: the handler answers and one error line is logged (H2)", async () => {
        signIn("firmAdmin");
        state.entError = new Error("connection lost");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" });
        expect(response.status).toBe(200);
        expect(error.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining("[entitlements] error where=withAuth firm=")]);
        error.mockRestore();
    });

    it("explicit options override the route table", async () => {
        signIn("firmAdmin");
        state.ent = makeEnt({ off: ["stock"] });
        expect((await call(withAuth(ok, ["firmAdmin"], undefined, { module: null }), "/api/stock")).status).toBe(200);
        expect((await call(withAuth(ok, ["firmAdmin"], undefined, { module: "stock" }), "/api/anything")).status).toBe(403);
    });

    it("answers 404 EDITION_NOT_AVAILABLE for a SaaS-only route in a single-firm build", async () => {
        signIn("firmAdmin");
        process.env.SMARTCARE_EDITION = "single-firm";
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/firm-admin/transactions");
        delete process.env.SMARTCARE_EDITION;
        expect(response.status).toBe(404);
        expect((await response.json()).code).toBe("EDITION_NOT_AVAILABLE");
    });

    it("treats an unmapped route as core and logs it", async () => {
        signIn("firmAdmin");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/brand-new")).status).toBe(200);
        expect(warn.mock.calls[0][0]).toContain("[entitlements] unmapped route GET /api/brand-new");
    });
});

describe("enforcement modes", () => {
    afterEach(() => {
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        delete process.env.LIMITS_ENFORCEMENT;
        vi.restoreAllMocks();
    });
    beforeEach(() => {
        signIn("employee", {}, { permissions: ["stock"] });
        state.ent = makeEnt({ off: ["stock"], state: "readOnly" });
        state.entError = null;
        state.entCalls = 0;
    });

    it("defaults to shadow when unset: logs would-deny and lets the request through", async () => {
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        delete process.env.LIMITS_ENFORCEMENT;
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const response = await call(withAuth(ok, ["employee"], "stock"), "/api/stock", { method: "POST" });
        expect(response.status).toBe(200);
        expect(response.headers.get("X-SC-Entitlements-Version")).toBe("3.1");
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toBe(`[entitlements] would-deny code=FEATURE_DISABLED firm=${FIRM} route=/api/stock method=POST role=employee`);
    });

    it("treats an unknown value as shadow", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "banana";
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect((await call(withAuth(ok, ["employee"], "stock"), "/api/stock")).status).toBe(200);
    });

    it("on refuses", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        expect((await call(withAuth(ok, ["employee"], "stock"), "/api/stock")).status).toBe(403);
    });

    it("off skips every check and the lookup", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        process.env.LIMITS_ENFORCEMENT = "off";
        const response = await call(withAuth(ok, ["employee"], "stock"), "/api/stock", { method: "POST" });
        expect(response.status).toBe(200);
        expect(state.entCalls).toBe(0);
    });
});

describe("guardPublic", () => {
    beforeEach(() => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        state.entError = null;
    });
    afterEach(() => {
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        delete process.env.LIMITS_ENFORCEMENT;
        delete process.env.SMARTCARE_EDITION;
    });

    it("refuses a blocked firm, a login role whose module is off, and a mobile client without mobile-app", async () => {
        state.ent = makeEnt({ state: "blocked" });
        expect((await guardPublic({ firmId: FIRM, route: "/api/auth/login" }))?.status).toBe(403);
        state.ent = makeEnt({ off: ["engineers"] });
        const response = await guardPublic({ firmId: FIRM, route: "/api/auth/login", loginRole: "engineer" });
        expect(await response?.json()).toMatchObject({ code: "FEATURE_DISABLED", module: "engineers" });
        state.ent = makeEnt({ off: ["mobile-app"] });
        expect(await (await guardPublic({ firmId: FIRM, route: "/api/auth/login", mobileClient: true }))?.json()).toMatchObject({ module: "mobile-app" });
    });

    it("lets everything through when the firm is unknown, absent, or the checks are off", async () => {
        state.entError = new Error("Firm not found.");
        expect(await guardPublic({ firmId: FIRM, route: "/api/auth/login" })).toBeNull();
        expect(await guardPublic({ route: "/api/auth/login" })).toBeNull();
        state.entError = null;
        state.ent = makeEnt({ state: "blocked" });
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        expect(await guardPublic({ firmId: FIRM, route: "/api/auth/login" })).not.toBeNull(); // the lifecycle follows LIMITS_ENFORCEMENT
        process.env.LIMITS_ENFORCEMENT = "off";
        expect(await guardPublic({ firmId: FIRM, route: "/api/auth/login" })).toBeNull();
    });

    it("answers 404 for a route that does not exist in this edition", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const response = await guardPublic({ firmId: FIRM, route: "/api/auth/register", editions: ["saas"] });
        expect(response?.status).toBe(404);
    });

    it("refuses writes in read-only", async () => {
        state.ent = makeEnt({ state: "readOnly" });
        expect((await guardPublic({ firmId: FIRM, route: "/api/public/inquiries", write: true }))?.status).toBe(403);
        expect(await guardPublic({ firmId: FIRM, route: "/api/public/service-requests/x" })).toBeNull();
    });
});
