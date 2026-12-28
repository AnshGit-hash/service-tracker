import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mongo = vi.hoisted(() => ({ firms: new Map<string, unknown>(), templates: new Map<string, unknown>(), firmReads: 0, templateReads: 0 }));

vi.mock("@/lib/mongodb", () => ({
    connectToDatabase: async () => ({
        db: {
            collection: (name: string) => ({
                findOne: async (filter: { _id?: ObjectId; key?: string }) => {
                    if (name === "firms") {
                        mongo.firmReads++;
                        return mongo.firms.get(String(filter._id)) ?? null;
                    }
                    mongo.templateReads++;
                    return mongo.templates.get(String(filter.key)) ?? null;
                },
            }),
        },
    }),
}));

import { TtlCache, firmCache, invalidateAll, invalidateFirm, invalidateTemplates, templateCache } from "@/lib/entitlements/cache";
import { AccessBlockedError, AccessReadOnlyError, FeatureDisabledError, LimitReachedError, ModuleDependencyError, ModuleNotEnabledError, isEntitlementError } from "@/lib/entitlements/errors";
import { assertFirmModule, isFirmModuleOn } from "@/lib/entitlements/firm-checks";
import { getEntitlements, resolveFirm, type FirmEntitlementSource } from "@/lib/entitlements/resolver";
import { LEGACY_ADVANCED, LEGACY_BASIC, SEED_TEMPLATES, builtInTemplate, legacyKeyFor } from "@/lib/entitlements/templates";
import { validateModuleSet } from "@/lib/modules/access";
import { LIMIT_KEYS, MODULE_KEYS } from "@/lib/modules/registry";

const NOW = new Date("2026-12-11T06:00:00Z");
const firmDoc = (extra: Partial<FirmEntitlementSource> = {}): FirmEntitlementSource => ({ _id: new ObjectId(), name: "Acme", type: "distributor", ...extra });
const resolve = (firm: FirmEntitlementSource, templateKey = legacyKeyFor(firm), now = NOW) => resolveFirm(firm, builtInTemplate(templateKey)!, now);

describe("templates", () => {
    it("seeds legacy-basic, legacy-advanced, basic, pro, enterprise", () => {
        expect(SEED_TEMPLATES.map((t) => t.key)).toEqual([LEGACY_BASIC, LEGACY_ADVANCED, "basic", "pro", "enterprise"]);
        expect(SEED_TEMPLATES.filter((t) => t.system).map((t) => t.key)).toEqual([LEGACY_BASIC, LEGACY_ADVANCED]);
    });

    it("every template turns all modules on except the opt-in ones, and is dependency-consistent", () => {
        for (const template of SEED_TEMPLATES) {
            for (const key of MODULE_KEYS) expect(template.modules[key], key).toBe(key !== "brand-warranty");
            expect(validateModuleSet(template.modules).ok).toBe(true);
            expect(template.lifecycle).toEqual({ graceDays: 5, readOnlyDays: 30 });
        }
    });

    it("marks the draft plans as placeholders", () => {
        for (const key of ["basic", "pro", "enterprise"]) {
            expect(builtInTemplate(key)!.description).toContain("set by Founder later (Q3)");
            expect(LIMIT_KEYS.every((limit) => builtInTemplate(key)!.limits[limit] === null)).toBe(true);
        }
    });

    it("picks the Legacy template from the tier", () => {
        expect(legacyKeyFor({})).toBe(LEGACY_BASIC);
        expect(legacyKeyFor({ subscriptionTier: "basic" })).toBe(LEGACY_BASIC);
        expect(legacyKeyFor({ subscriptionTier: "advanced" })).toBe(LEGACY_ADVANCED);
    });
});

describe("Legacy default (a firm document without the new fields)", () => {
    it("legacy-basic: 100 requests a month, 2 employees, the rest unlimited", () => {
        const { entitlements } = resolve(firmDoc({ subscriptionTier: "basic" }));
        expect(entitlements.limits).toEqual({ employees: 2, engineers: null, monthlyServiceRequests: 100, products: null, storageGb: null, branches: null });
        expect(entitlements.source).toBe("legacy-default");
        expect(entitlements.plan).toEqual({ templateKey: LEGACY_BASIC, name: "Legacy (Basic)", overridden: false });
        expect(entitlements.version).toBe("0.2");
        expect(entitlements.edition).toBe("saas");
    });

    it("legacy-advanced: 200 requests a month, nothing else limited", () => {
        const { entitlements } = resolve(firmDoc({ subscriptionTier: "advanced" }));
        expect(entitlements.limits).toEqual({ employees: null, engineers: null, monthlyServiceRequests: 200, products: null, storageGb: null, branches: null });
        expect(entitlements.plan?.templateKey).toBe(LEGACY_ADVANCED);
    });

    it("has every module on except WhatsApp, which follows enableWhatsApp (missing = off), and the opt-in ones, which are off", () => {
        for (const tier of ["basic", "advanced"] as const) {
            const off = resolve(firmDoc({ subscriptionTier: tier })).entitlements.modules;
            const on = resolve(firmDoc({ subscriptionTier: tier, enableWhatsApp: true })).entitlements.modules;
            const explicitOff = resolve(firmDoc({ subscriptionTier: tier, enableWhatsApp: false })).entitlements.modules;
            expect(off["whatsapp-notifications"]).toBe(false);
            expect(explicitOff["whatsapp-notifications"]).toBe(false);
            expect(on["whatsapp-notifications"]).toBe(true);
            expect([off["brand-warranty"], on["brand-warranty"]]).toEqual([false, false]);
            expect(MODULE_KEYS.filter((key) => key !== "whatsapp-notifications" && key !== "brand-warranty").every((key) => off[key] && on[key])).toBe(true);
        }
    });

    it("keeps the 5 + 30 day lifecycle: an expired Legacy firm gets read-only before it is blocked (D3)", () => {
        const expiry = new Date("2026-12-05T18:29:59.999Z");
        const at = (iso: string) => resolve(firmDoc({ subscriptionExpiryDate: expiry }), LEGACY_BASIC, new Date(iso)).entitlements.access;
        expect(at("2026-12-05T18:00:00Z").state).toBe("active");
        expect(at("2026-12-07T06:00:00Z").state).toBe("grace");
        expect(at("2026-12-20T06:00:00Z").state).toBe("readOnly");
        expect(at("2027-01-09T18:00:00Z").state).toBe("readOnly");
        expect(at("2027-01-09T18:31:00Z").state).toBe("blocked");
    });

    it("a firm without an expiry date is active", () => {
        expect(resolve(firmDoc()).entitlements.access).toEqual({ state: "active" });
    });
});

describe("filling and defence", () => {
    const stored = (overrides: Partial<NonNullable<FirmEntitlementSource["entitlements"]>>): FirmEntitlementSource["entitlements"] => ({
        modules: {},
        limits: {},
        lifecycle: { graceDays: 5, readOnlyDays: 30 },
        overrides: { modules: [], limits: [], lifecycle: false },
        version: 7,
        updatedAt: NOW,
        ...overrides,
    });

    it("fills missing module and limit keys from the template", () => {
        const firm = firmDoc({ plan: { templateKey: LEGACY_BASIC }, entitlements: stored({ modules: { stock: false, "tally-billing": false }, limits: { employees: 10 } }) });
        const { entitlements } = resolve(firm, LEGACY_BASIC);
        expect(entitlements.modules["tally-billing"]).toBe(false);
        expect(entitlements.modules.stock).toBe(false);
        expect(entitlements.modules.contacts).toBe(true);
        expect(entitlements.limits.employees).toBe(10);
        expect(entitlements.limits.monthlyServiceRequests).toBe(100);
        expect(entitlements.source).toBe("plan");
        expect(entitlements.version).toBe("7.2");
    });

    it("an explicit null limit stays unlimited and does not fall back to the template", () => {
        const { entitlements } = resolve(firmDoc({ entitlements: stored({ limits: { monthlyServiceRequests: null, employees: 0 } }) }), LEGACY_BASIC);
        expect(entitlements.limits.monthlyServiceRequests).toBeNull();
        expect(entitlements.limits.employees).toBe(0);
    });

    it("ignores invalid stored limits and lifecycle", () => {
        const firm = firmDoc({ entitlements: stored({ limits: { employees: -3, products: 1.5 as number }, lifecycle: { graceDays: -1, readOnlyDays: 2 } }) });
        const { entitlements } = resolve(firm, LEGACY_BASIC);
        expect(entitlements.limits.employees).toBe(2);
        expect(entitlements.limits.products).toBeNull();
    });

    it("uses the firm's own lifecycle over the template's", () => {
        const firm = firmDoc({
            subscriptionExpiryDate: new Date("2026-12-05T18:29:59.999Z"),
            entitlements: stored({ lifecycle: { graceDays: 0, readOnlyDays: 0 } }),
        });
        expect(resolve(firm, LEGACY_BASIC).entitlements.access.state).toBe("blocked");
    });

    it("ignores unknown keys and drops them from the result", () => {
        const firm = firmDoc({ entitlements: stored({ modules: { "future-thing": true } as never, limits: { "future-limit": 3 } as never }) });
        const { entitlements } = resolve(firm, LEGACY_BASIC);
        expect(Object.keys(entitlements.modules).sort()).toEqual([...MODULE_KEYS].sort());
        expect(Object.keys(entitlements.limits).sort()).toEqual([...LIMIT_KEYS].sort());
    });

    it("turns off broken dependants without writing, and reports them", () => {
        const firm = firmDoc({ entitlements: stored({ modules: { companies: false } }) });
        const result = resolve(firm, LEGACY_BASIC);
        expect(result.entitlements.modules.products).toBe(false);
        expect(result.entitlements.modules["service-requests"]).toBe(false);
        expect(result.disabledByDependency).toContain("products");
        expect(validateModuleSet(result.entitlements.modules).ok).toBe(true);
        expect(firm.entitlements?.modules.products).toBeUndefined();
    });

    it("reports overridden when the firm has overrides", () => {
        const firm = firmDoc({ entitlements: stored({ overrides: { modules: ["stock"], limits: [], lifecycle: false } }) });
        expect(resolve(firm, LEGACY_BASIC).entitlements.plan?.overridden).toBe(true);
    });

    it("a non-Legacy template missing a key leaves the module off", () => {
        const template = { ...builtInTemplate("pro")!, modules: { contacts: true } };
        const { entitlements } = resolveFirm(firmDoc(), template, NOW);
        expect(entitlements.modules.contacts).toBe(true);
        expect(entitlements.modules.stock).toBe(false);
    });
});

describe("service-center firms", () => {
    it("are free: no modules, no limits, no expiry", () => {
        const firm = firmDoc({ type: "service-center", subscriptionExpiryDate: new Date("2020-01-01") });
        const { entitlements } = resolve(firm);
        expect(MODULE_KEYS.every((key) => entitlements.modules[key] === false)).toBe(true);
        expect(entitlements.access).toEqual({ state: "active" });
        expect(entitlements.plan).toBeUndefined();
    });
});

describe("getEntitlements (cache and loading)", () => {
    beforeEach(() => {
        mongo.firms.clear();
        mongo.templates.clear();
        mongo.firmReads = 0;
        mongo.templateReads = 0;
        invalidateAll();
    });

    it("resolves a bare firm to Legacy through the built-in templates and caches the reads", async () => {
        const firm = firmDoc({ subscriptionTier: "advanced" });
        mongo.firms.set(String(firm._id), firm);
        const first = await getEntitlements(String(firm._id), NOW);
        const second = await getEntitlements(String(firm._id), NOW);
        expect(first.limits.monthlyServiceRequests).toBe(200);
        expect(second).toEqual(first);
        expect(mongo.firmReads).toBe(1);
        expect(mongo.templateReads).toBe(1);
    });

    it("prefers a planTemplates document over the built-in", async () => {
        const firm = firmDoc({ plan: { templateKey: "pro" } });
        mongo.firms.set(String(firm._id), firm);
        mongo.templates.set("pro", { ...builtInTemplate("pro")!, limits: { employees: 7 }, modules: { contacts: true } });
        const ent = await getEntitlements(String(firm._id), NOW);
        expect(ent.limits.employees).toBe(7);
        expect(ent.modules.contacts).toBe(true);
        expect(ent.modules.stock).toBe(false);
    });

    it("invalidate shows a changed firm at once, and the TTL expires old entries", async () => {
        const firm = firmDoc();
        const id = String(firm._id);
        mongo.firms.set(id, firm);
        expect((await getEntitlements(id, NOW)).modules.stock).toBe(true);
        mongo.firms.set(id, { ...firm, entitlements: { modules: { stock: false }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["stock"], limits: [], lifecycle: false }, version: 1, updatedAt: NOW } });
        expect((await getEntitlements(id, NOW)).modules.stock).toBe(true);
        invalidateFirm(id);
        expect((await getEntitlements(id, NOW)).modules.stock).toBe(false);
        invalidateTemplates();
        expect(templateCache.size).toBe(0);
    });

    it("computes the access state from the clock on every call, even from a cached firm", async () => {
        const firm = firmDoc({ subscriptionExpiryDate: new Date("2026-12-05T18:29:59.999Z") });
        const id = String(firm._id);
        mongo.firms.set(id, firm);
        expect((await getEntitlements(id, new Date("2026-12-05T10:00:00Z"))).access.state).toBe("active");
        expect((await getEntitlements(id, new Date("2026-12-06T10:00:00Z"))).access.state).toBe("grace");
        expect(mongo.firmReads).toBe(1);
    });

    it("rejects an unknown or invalid firm id", async () => {
        await expect(getEntitlements(String(new ObjectId()), NOW)).rejects.toThrow("Firm not found.");
        await expect(getEntitlements("nope", NOW)).rejects.toThrow("Firm not found.");
    });

    it("cached lookup is under 5 ms at the median", async () => {
        const firm = firmDoc({ subscriptionTier: "basic", subscriptionExpiryDate: new Date("2027-03-31T18:29:59.999Z") });
        const id = String(firm._id);
        mongo.firms.set(id, firm);
        await getEntitlements(id, NOW);
        const samples: number[] = [];
        for (let i = 0; i < 2000; i++) {
            const start = performance.now();
            await getEntitlements(id, NOW);
            samples.push(performance.now() - start);
        }
        samples.sort((a, b) => a - b);
        expect(samples[Math.floor(samples.length / 2)]).toBeLessThan(5);
    });

    it("firm-checks: isFirmModuleOn and assertFirmModule", async () => {
        const firm = firmDoc({ enableWhatsApp: false });
        const id = String(firm._id);
        mongo.firms.set(id, firm);
        expect(await isFirmModuleOn(id, "stock")).toBe(true);
        expect(await isFirmModuleOn(id, "whatsapp-notifications")).toBe(false);
        await expect(assertFirmModule(id, "stock")).resolves.toBeUndefined();
        await expect(assertFirmModule(id, "whatsapp-notifications")).rejects.toBeInstanceOf(FeatureDisabledError);
    });

    it("logs an inconsistent stored set once and never writes", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const firm = firmDoc({ entitlements: { modules: { companies: false }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: [], limits: [], lifecycle: false }, version: 1, updatedAt: NOW } });
        mongo.firms.set(String(firm._id), firm);
        await getEntitlements(String(firm._id), NOW);
        await getEntitlements(String(firm._id), NOW);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain("entitlement.inconsistent");
        warn.mockRestore();
    });
});

describe("TtlCache", () => {
    it("expires after the TTL and evicts the least recently used entry", () => {
        let now = 0;
        const cache = new TtlCache<number>(30_000, 2, () => now);
        cache.set("a", 1);
        cache.set("b", 2);
        cache.get("a");
        cache.set("c", 3);
        expect(cache.get("b")).toBeUndefined();
        expect(cache.get("a")).toBe(1);
        now = 29_999;
        expect(cache.get("a")).toBe(1);
        now = 60_000;
        expect(cache.get("a")).toBeUndefined();
        expect(cache.size).toBeLessThanOrEqual(2);
    });

    it("module-level caches start empty", () => {
        invalidateAll();
        expect(firmCache.size).toBe(0);
    });
});

describe("error contract (P2.3.8)", () => {
    it("builds the documented bodies and statuses", () => {
        expect(new FeatureDisabledError("tally-billing").toBody()).toEqual({
            error: "This feature is not available for your organization. Please contact your administrator.",
            code: "FEATURE_DISABLED",
            module: "tally-billing",
        });
        expect(new FeatureDisabledError("stock").status).toBe(403);
        const limit = new LimitReachedError("employees", 2, 2);
        expect(limit.toBody()).toEqual({
            error: "Your organization has reached its limit of 2 employees. Ask your administrator to contact the provider.",
            code: "LIMIT_REACHED",
            resource: "employees",
            limit: 2,
            usage: 2,
        });
        expect(new AccessReadOnlyError("2027-01-09").toBody()).toMatchObject({ code: "ACCESS_READ_ONLY", readOnlyEndsOn: "2027-01-09" });
        expect(new AccessBlockedError().toBody()).toEqual({ error: "Your organization's access has ended. Please contact support.", code: "ACCESS_BLOCKED" });
        const dependency = new ModuleDependencyError([{ module: "stock", requires: "products" }], []);
        expect(dependency.status).toBe(422);
        expect(dependency.toBody()).toMatchObject({ code: "MODULE_DEPENDENCY", missing: [{ module: "stock", requires: "products" }], dependants: [] });
        expect(new ModuleNotEnabledError(["stock"]).status).toBe(400);
        expect(isEntitlementError(limit)).toBe(true);
        expect(isEntitlementError(new Error("x"))).toBe(false);
    });
});
