import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
    user: {} as Record<string, unknown>,
    token: {} as Record<string, unknown>,
    ent: null as unknown,
    entError: null as Error | null,
    provider: null as unknown,
    usageError: null as Error | null,
}));

vi.mock("@/lib/mongodb", () => ({
    connectToDatabase: async () => ({ db: { collection: () => ({ findOne: async () => state.user }) } }),
}));
vi.mock("@/lib/services/auth.service", () => ({ verifyJwtToken: async () => ({ ...state.token }) }));
vi.mock("@/lib/entitlements/resolver", () => ({
    getEntitlements: async () => {
        if (state.entError) throw state.entError;
        return state.ent;
    },
}));
vi.mock("@/lib/entitlements/limits", () => ({
    getMonthlyUsage: async (_firmId: string, limit: number | null) => {
        if (state.usageError) throw state.usageError;
        return { used: 42, limit, period: "2026-12" };
    },
}));
vi.mock("@/lib/entitlements/provider", () => ({ getProviderContact: async () => state.provider }));

import { GET as getEntitlementsRoute } from "@/app/api/me/entitlements/route";
import { GET as getModulesRoute } from "@/app/api/meta/modules/route";
import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { LIMITS, LIMIT_KEYS, MODULES, MODULE_KEYS, REGISTRY_VERSION, type ModuleKey } from "@/lib/modules/registry";

const FIRM = String(new ObjectId());
const ent = (access: EffectiveEntitlements["access"] = { state: "active" }): EffectiveEntitlements => ({
    edition: "saas",
    firmId: FIRM,
    version: "3.1",
    source: "plan",
    plan: { templateKey: "legacy-basic", name: "Legacy (Basic)", overridden: false },
    modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, key !== "whatsapp-notifications"])) as Record<ModuleKey, boolean>,
    limits: { employees: 2, engineers: null, monthlyServiceRequests: 100, products: null, storageGb: null, branches: null },
    access,
    setupNeeded: [],
    branding: { firmName: "Acme", logoUrl: null, poweredBy: true },
});

function signIn(role: string, firmId: string | null = FIRM) {
    const id = new ObjectId();
    state.user = { _id: id, role, status: "active", firmId: firmId ? new ObjectId(firmId) : null };
    state.token = { id: String(id), role };
}
const get = (route: typeof getEntitlementsRoute, path: string) =>
    route(new NextRequest(`http://localhost${path}`, { headers: { cookie: "token=abc" } }), { params: Promise.resolve({}) });

beforeEach(() => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    state.ent = ent();
    state.entError = null;
    state.usageError = null;
    state.provider = { name: "SmartCare Support", email: "support@example.com", phone: null };
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    delete process.env.LIMITS_ENFORCEMENT;
});

describe("GET /api/me/entitlements", () => {
    it("firm admin gets the full payload with plan and provider", async () => {
        signIn("firmAdmin");
        const response = await get(getEntitlementsRoute, "/api/me/entitlements");
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(body).toMatchObject({ edition: "saas", firmId: FIRM, version: "3.1", source: "plan", setupNeeded: [], plan: { templateKey: "legacy-basic" } });
        expect(body.modules["whatsapp-notifications"]).toBe(false);
        expect(body.limits.employees).toBe(2);
        expect(body.provider).toEqual({ name: "SmartCare Support", email: "support@example.com", phone: null });
        expect(response.headers.get("X-SC-Entitlements-Version")).toBe(body.version);
    });

    it.each(["employee", "engineer", "branchManager"])("%s gets the payload without plan", async (role) => {
        signIn(role);
        const body = await (await get(getEntitlementsRoute, "/api/me/entitlements")).json();
        expect(body.plan).toBeUndefined();
        expect(body.firmId).toBe(FIRM);
        expect(body.modules.stock).toBe(true);
    });

    it("M1: carries the server's rollout modes and whether this is an impersonation session", async () => {
        signIn("firmAdmin");
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        delete process.env.LIMITS_ENFORCEMENT;
        expect(await (await get(getEntitlementsRoute, "/api/me/entitlements")).json()).toMatchObject({ enforcement: { modules: "shadow", limits: "on" }, masterOverride: false });
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        process.env.LIMITS_ENFORCEMENT = "off";
        state.token = { ...state.token, masterOverride: true };
        expect(await (await get(getEntitlementsRoute, "/api/me/entitlements")).json()).toMatchObject({ enforcement: { modules: "on", limits: "off" }, masterOverride: true });
        delete process.env.LIMITS_ENFORCEMENT;
    });

    it.each(["firmAdmin", "employee", "engineer", "branchManager"])("M3: %s gets this month's service-request usage, nothing else of /api/me/usage", async (role) => {
        signIn(role);
        const body = await (await get(getEntitlementsRoute, "/api/me/entitlements")).json();
        expect(body.usage).toEqual({ monthlyServiceRequests: { used: 42, limit: 100, period: "2026-12" } });
    });

    it("M3: a failing usage read leaves the rest of the payload intact", async () => {
        signIn("employee");
        state.usageError = new Error("db down");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const response = await get(getEntitlementsRoute, "/api/me/entitlements");
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.usage).toBeUndefined();
        expect(body.limits.monthlyServiceRequests).toBe(100);
        expect(error).toHaveBeenCalledWith(expect.stringContaining("[entitlements] error where=me/entitlements.usage"));
        error.mockRestore();
    });

    it("omits provider when none is set", async () => {
        signIn("employee");
        state.provider = null;
        expect("provider" in (await (await get(getEntitlementsRoute, "/api/me/entitlements")).json())).toBe(false);
    });

    it("masterAdmin gets everything on, no limits, no firmId", async () => {
        signIn("masterAdmin", null);
        const body = await (await get(getEntitlementsRoute, "/api/me/entitlements")).json();
        expect(body.firmId).toBeUndefined();
        expect(MODULE_KEYS.every((key) => body.modules[key] === true)).toBe(true);
        expect(LIMIT_KEYS.every((key) => body.limits[key] === null)).toBe(true);
        expect(body.access).toEqual({ state: "active" });
        expect(body.edition).toBe("saas");
    });

    it.each(["customer", "service-center"])("%s gets only edition and branding", async (role) => {
        signIn(role, null);
        const body = await (await get(getEntitlementsRoute, "/api/me/entitlements")).json();
        expect(Object.keys(body).sort()).toEqual(["branding", "edition", "enforcement", "masterOverride", "version"]);
    });

    it("answers 200 for blocked and read-only firms and for off employee/mobile modules, never 403", async () => {
        for (const access of [{ state: "blocked" as const }, { state: "readOnly" as const, readOnlyEndsOn: "2027-01-09" }]) {
            signIn("employee");
            state.ent = { ...ent(access), modules: { ...ent().modules, employees: false, "mobile-app": false } };
            const response = await getEntitlementsRoute(
                new NextRequest("http://localhost/api/me/entitlements", { headers: { Authorization: "Bearer abc" } }),
                { params: Promise.resolve({}) },
            );
            expect(response.status).toBe(200);
            expect((await response.json()).access.state).toBe(access.state);
        }
    });

    it("falls back to edition and branding when the firm no longer exists", async () => {
        signIn("firmAdmin");
        state.entError = new Error("Firm not found.");
        const response = await get(getEntitlementsRoute, "/api/me/entitlements");
        expect(response.status).toBe(200);
        expect(Object.keys(await response.json()).sort()).toEqual(["branding", "edition", "enforcement", "masterOverride", "version"]);
    });
});

describe("GET /api/meta/modules", () => {
    it("matches the registry", async () => {
        signIn("customer", null);
        const body = await (await get(getModulesRoute, "/api/meta/modules")).json();
        expect(body.registryVersion).toBe(REGISTRY_VERSION);
        expect(body.modules.map((m: { key: string }) => m.key)).toEqual(MODULE_KEYS);
        expect(body.limits.map((l: { key: string }) => l.key)).toEqual(LIMIT_KEYS);
        const challans = body.modules.find((m: { key: string }) => m.key === "transport-challans");
        expect(challans).toEqual({
            key: "transport-challans",
            prdCode: "M12",
            name: MODULES["transport-challans"].name,
            description: MODULES["transport-challans"].description,
            requires: ["service-centers", "stock"],
            permissionKey: "transport-challans",
            editions: ["saas", "single-firm"],
        });
        expect(body.modules.find((m: { key: string }) => m.key === "engineers").requires).toEqual([{ anyOf: ["on-site", "installation"] }]);
        expect(body.limits[2]).toEqual({ key: "monthlyServiceRequests", label: LIMITS.monthlyServiceRequests.label, unit: "requests", period: "month" });
    });
});
