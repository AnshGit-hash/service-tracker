import { describe, expect, it } from "vitest";
import { validateModuleSet } from "@/lib/modules/access";
import {
    CORE_AREAS,
    LIMITS,
    LIMIT_KEYS,
    MODULES,
    MODULE_KEYS,
    PLATFORM_AREAS,
    REGISTRY_VERSION,
    SINGLE_FIRM_AREAS,
    type ModuleKey,
    type Requirement,
} from "@/lib/modules/registry";
import { ALL_EMPLOYEE_PERMISSION_KEYS } from "@/lib/permissions";

const EXPECTED_KEYS: ModuleKey[] = [
    "service-requests", "customer-portal", "public-tracking", "on-site", "engineers", "branches", "products",
    "companies", "stock", "installation", "service-centers", "transport-challans", "reports", "tally-billing",
    "contacts", "deleted-logs", "whatsapp-notifications", "serial-anchors", "mobile-app", "employees",
    "brand-warranty",
];

/** ARCHITECTURE P2.1.2, column "Requires (hard)". */
const DEPENDENCY_TABLE: Record<ModuleKey, Requirement[]> = {
    "service-requests": ["contacts", "products"],
    "customer-portal": ["service-requests"],
    "public-tracking": ["service-requests"],
    "on-site": ["engineers", "contacts", "products"],
    engineers: [{ anyOf: ["on-site", "installation"] }],
    branches: ["on-site", "stock"],
    products: ["companies"],
    companies: [],
    stock: ["products", "contacts"],
    installation: ["engineers", "products", "contacts"],
    "service-centers": ["service-requests"],
    "transport-challans": ["service-centers", "stock"],
    reports: ["service-requests"],
    "tally-billing": [],
    contacts: [],
    "deleted-logs": ["service-requests"],
    "whatsapp-notifications": [],
    "serial-anchors": ["products", { anyOf: ["service-requests", "on-site"] }],
    "mobile-app": [],
    employees: [],
    "brand-warranty": [],
};

const allOn = () => Object.fromEntries(MODULE_KEYS.map((key) => [key, true])) as Record<ModuleKey, boolean>;

describe("registry", () => {
    it("has exactly the 21 switchable modules", () => {
        expect([...MODULE_KEYS].sort()).toEqual([...EXPECTED_KEYS].sort());
        expect(MODULE_KEYS).toHaveLength(21);
        for (const key of MODULE_KEYS) expect(MODULES[key].key).toBe(key);
    });

    it("has exactly the 6 limits", () => {
        expect([...LIMIT_KEYS].sort()).toEqual(
            ["branches", "employees", "engineers", "monthlyServiceRequests", "products", "storageGb"],
        );
        for (const key of LIMIT_KEYS) expect(LIMITS[key].key).toBe(key);
        expect(LIMITS.monthlyServiceRequests.period).toBe("month");
    });

    it("matches the dependency table of P2.1.2 row by row", () => {
        for (const key of MODULE_KEYS) expect({ key, requires: MODULES[key].requires }).toEqual({ key, requires: DEPENDENCY_TABLE[key] });
    });

    it("only requires known modules and never itself", () => {
        for (const key of MODULE_KEYS) {
            for (const requirement of MODULES[key].requires) {
                const targets = typeof requirement === "string" ? [requirement] : requirement.anyOf;
                for (const target of targets) {
                    expect(MODULE_KEYS).toContain(target);
                    expect(target).not.toBe(key);
                }
            }
        }
    });

    it("uses unique PRD codes, none of them M13 (Billing and History is not switchable)", () => {
        const codes = MODULE_KEYS.map((key) => MODULES[key].prdCode);
        expect(new Set(codes).size).toBe(21);
        expect(codes).not.toContain("M13");
    });

    it("uses the employee permission keys as they are", () => {
        const keys = MODULE_KEYS.map((key) => MODULES[key].permissionKey).filter((key): key is string => !!key);
        for (const key of keys) expect(ALL_EMPLOYEE_PERMISSION_KEYS).toContain(key);
        expect([...new Set(keys)].sort()).toEqual([...ALL_EMPLOYEE_PERMISSION_KEYS].sort());
    });

    it("gates the logins of employee, engineer and branch manager roles", () => {
        expect(MODULES.employees.loginRoles).toEqual(["employee"]);
        expect(MODULES.engineers.loginRoles).toEqual(["engineer"]);
        expect(MODULES.branches.loginRoles).toEqual(["branchManager"]);
    });

    it("keeps core, platform and single-firm areas apart", () => {
        const all = [...CORE_AREAS, ...PLATFORM_AREAS, ...SINGLE_FIRM_AREAS];
        expect(new Set(all).size).toBe(all.length);
        expect(PLATFORM_AREAS).toContain("subscription-billing");
        expect(SINGLE_FIRM_AREAS).toContain("setup-wizard");
        expect(REGISTRY_VERSION).toBe(2);
    });
});

describe("validateModuleSet", () => {
    it("accepts all modules on and all modules off", () => {
        expect(validateModuleSet(allOn())).toEqual({ ok: true, missing: [], dependants: [] });
        expect(validateModuleSet({}).ok).toBe(true);
    });

    // Every row of the dependency table: turn the dependant on alone, then add each requirement.
    for (const key of EXPECTED_KEYS) {
        for (const requirement of DEPENDENCY_TABLE[key]) {
            it(`${key} on without ${JSON.stringify(requirement)} reports it missing`, () => {
                const result = validateModuleSet({ [key]: true });
                expect(result.ok).toBe(false);
                expect(result.missing).toContainEqual({ module: key, requires: requirement });
                const targets = typeof requirement === "string" ? [requirement] : requirement.anyOf;
                for (const target of targets) {
                    expect(result.dependants.find((d) => d.module === target)?.requiredBy).toContain(key);
                }
            });
        }
    }

    it("turning a required module off lists what depends on it", () => {
        const modules = { ...allOn(), products: false };
        const result = validateModuleSet(modules);
        expect(result.ok).toBe(false);
        expect(result.dependants.find((d) => d.module === "products")?.requiredBy).toEqual(
            ["service-requests", "on-site", "stock", "installation", "serial-anchors"],
        );
        expect(result.missing).toContainEqual({ module: "stock", requires: "products" });
    });

    it("anyOf is met by one member (engineers with installation only)", () => {
        const modules = { engineers: true, installation: true, products: true, companies: true, contacts: true };
        expect(validateModuleSet(modules)).toEqual({ ok: true, missing: [], dependants: [] });
    });

    it("anyOf fails when no member is on, and every member is a dependant", () => {
        const result = validateModuleSet({ engineers: true });
        expect(result.missing).toEqual([{ module: "engineers", requires: { anyOf: ["on-site", "installation"] } }]);
        expect(result.dependants).toEqual([
            { module: "on-site", requiredBy: ["engineers"] },
            { module: "installation", requiredBy: ["engineers"] },
        ]);
    });

    it("on-site and engineers may stand together (mutual dependency)", () => {
        const modules = { "on-site": true, engineers: true, contacts: true, products: true, companies: true };
        expect(validateModuleSet(modules).ok).toBe(true);
    });

    it("ignores unknown keys and treats missing keys as off", () => {
        expect(validateModuleSet({ "future-module": true, companies: true }).ok).toBe(true);
        expect(validateModuleSet({ stock: false, products: false }).ok).toBe(true);
    });
});
