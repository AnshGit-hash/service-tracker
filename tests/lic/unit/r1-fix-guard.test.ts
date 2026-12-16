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

const ok = async () => NextResponse.json({ ok: true });
const call = (handler: ReturnType<typeof withAuth>, path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    handler(new NextRequest(`http://localhost${path}`, { method: init.method ?? "GET", headers: { cookie: "token=abc", ...init.headers } }), { params: Promise.resolve({}) });

function signIn(role: string, extra: Record<string, unknown> = {}) {
    const id = new ObjectId();
    state.user = { _id: id, role, status: "active", firmId: new ObjectId(FIRM) };
    state.token = { id: String(id), role, ...extra };
}

const ENV_KEYS = ["ENTITLEMENTS_ENFORCEMENT", "LIMITS_ENFORCEMENT", "BUSINESS_TIMEZONE", "SMARTCARE_EDITION"];
beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
    state.ent = makeEnt();
    state.entError = null;
    state.entCalls = 0;
    signIn("firmAdmin");
});
afterEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
    vi.restoreAllMocks();
});

describe("H1: with both switches unset (module checks shadow, lifecycle on)", () => {
    it("a read-only firm cannot write and a blocked firm cannot do anything", async () => {
        state.ent = makeEnt({ state: "readOnly" });
        const write = await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" });
        expect(write.status).toBe(403);
        expect(await write.json()).toMatchObject({ code: "ACCESS_READ_ONLY" });
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(200);
        state.ent = makeEnt({ state: "blocked" });
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock")).status).toBe(403);
    });

    it("a module that is off is only logged (shadow)", async () => {
        state.ent = makeEnt({ off: ["stock"] });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" })).status).toBe(200);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("would-deny code=FEATURE_DISABLED"));
    });

    it("LIMITS_ENFORCEMENT=shadow logs the lifecycle refusal and lets the request through; off checks nothing", async () => {
        state.ent = makeEnt({ state: "readOnly" });
        process.env.LIMITS_ENFORCEMENT = "shadow";
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" })).status).toBe(200);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("would-deny code=ACCESS_READ_ONLY"));
        process.env.LIMITS_ENFORCEMENT = "off";
        warn.mockClear();
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" })).status).toBe(200);
        expect(warn).not.toHaveBeenCalled();
    });

    it("ENTITLEMENTS_ENFORCEMENT=off does not switch the lifecycle off", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        state.ent = makeEnt({ state: "readOnly" });
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" })).status).toBe(403);
    });
});

describe("H2: a check that cannot run never fails the request", () => {
    it("a resolver error in every mode: the handler answers, one [entitlements] error line", async () => {
        state.entError = new Error("connection lost");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        for (const mode of ["off", "shadow", "on"]) {
            process.env.ENTITLEMENTS_ENFORCEMENT = mode;
            expect((await call(withAuth(ok, ["firmAdmin"]), "/api/stock", { method: "POST" })).status).toBe(200);
        }
        expect(error.mock.calls.filter((c) => String(c[0]).startsWith("[entitlements] error where=withAuth"))).toHaveLength(3);
    });

    it("an invalid BUSINESS_TIMEZONE (trailing space is trimmed, garbage falls back) never throws", async () => {
        const { lifecycle, businessTimezone } = await import("@/lib/entitlements/lifecycle");
        const config = { graceDays: 5, readOnlyDays: 30 };
        process.env.BUSINESS_TIMEZONE = "Asia/Kolkata ";
        expect(businessTimezone()).toBe("Asia/Kolkata");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        process.env.BUSINESS_TIMEZONE = "GMT+5:30";
        expect(businessTimezone()).toBe("Asia/Kolkata");
        expect(lifecycle(new Date("2026-01-01T00:00:00Z"), config, new Date("2026-01-03T00:00:00Z")).state).toBe("grace");
        businessTimezone();
        expect(error.mock.calls.filter((c) => String(c[0]).includes("BUSINESS_TIMEZONE"))).toHaveLength(1);
    });

    it("a stored expiry that is not a valid date means no expiry, logged once per day", async () => {
        const { lifecycle } = await import("@/lib/entitlements/lifecycle");
        const config = { graceDays: 5, readOnlyDays: 30 };
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const now = new Date("2031-05-05T00:00:00Z");
        expect(lifecycle(new Date("not a date"), config, now)).toEqual({ state: "active" });
        expect(lifecycle("garbage" as unknown as Date, config, now)).toEqual({ state: "active" });
        expect(error.mock.calls.filter((c) => String(c[0]).includes("invalid subscriptionExpiryDate"))).toHaveLength(1);
        expect(lifecycle("2031-05-01", config, now).state).toBe("grace"); // a valid date string still works
    });
});

describe("L8: options merge over the route-table rule", () => {
    it("keeps the table's editions when only another option is given", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        // A SaaS-only route that a firm admin can call (a master admin cannot sign in at all in single-firm: edition-guard.test.ts).
        const response = await call(withAuth(ok, ["firmAdmin"], undefined, { readOnlySafe: true }), "/api/firm-admin/transactions", { method: "POST" });
        expect(response.status).toBe(404);
    });

    it("keeps the table's module when only readOnlySafe is given; an explicit module replaces it", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        state.ent = makeEnt({ off: ["stock"] });
        expect((await call(withAuth(ok, ["firmAdmin"], undefined, { readOnlySafe: true }), "/api/stock")).status).toBe(403);
        expect((await call(withAuth(ok, ["firmAdmin"], undefined, { module: null }), "/api/stock")).status).toBe(200);
    });
});

describe("L9 and path normalisation", () => {
    beforeEach(() => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    });

    it("firm-stock needs stock as well as branches", async () => {
        state.ent = makeEnt({ off: ["stock"] });
        const response = await call(withAuth(ok, ["firmAdmin"]), "/api/on-site/transfers/firm-stock");
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ code: "FEATURE_DISABLED", module: "stock" });
        state.ent = makeEnt({ off: ["branches"] });
        expect(await (await call(withAuth(ok, ["firmAdmin"]), "/api/on-site/transfers/firm-stock")).json()).toMatchObject({ module: "branches" });
        state.ent = makeEnt();
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/on-site/transfers/firm-stock")).status).toBe(200);
        state.ent = makeEnt({ off: ["stock"] });
        expect((await call(withAuth(ok, ["firmAdmin"]), "/api/on-site/transfers/other")).status).toBe(200);
    });

    it("an encoded, doubled or trailing-slash path reaches the same rule as the plain one", async () => {
        state.ent = makeEnt({ off: ["stock"] });
        for (const path of ["/api/%73tock", "/api/st%6fck", "//api//stock", "/api/stock/", "/api/./stock"]) {
            expect((await call(withAuth(ok, ["firmAdmin"]), path)).status, path).toBe(403);
        }
    });
});
