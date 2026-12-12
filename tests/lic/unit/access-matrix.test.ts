import { describe, expect, it } from "vitest";
import {
    canUse,
    disabledPermissionKeys,
    effectivePermissionKeys,
    enforceDependencies,
    isModuleOn,
    mergePermissionsOnUpdate,
    type AccessSubject,
} from "@/lib/modules/access";
import { MODULES, MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";
import { ALL_EMPLOYEE_PERMISSION_KEYS } from "@/lib/permissions";

const allOn = () => Object.fromEntries(MODULE_KEYS.map((key) => [key, true])) as Record<ModuleKey, boolean>;
const withModule = (key: ModuleKey, on: boolean) => ({ modules: { ...allOn(), [key]: on } });

const withPermissionKey = MODULE_KEYS.filter((key) => MODULES[key].permissionKey);
const adminOnly = MODULE_KEYS.filter((key) => MODULES[key].adminOnly);

describe("canUse matrix (US-010): every module that has a permission key", () => {
    it("covers all 9 permission keys", () => {
        expect(new Set(withPermissionKey.map((key) => MODULES[key].permissionKey)).size).toBe(ALL_EMPLOYEE_PERMISSION_KEYS.length);
    });

    for (const key of withPermissionKey) {
        const permissionKey = MODULES[key].permissionKey!;
        describe(`${key} (permission "${permissionKey}")`, () => {
            const employee = (permissions?: string[]): AccessSubject => ({ role: "employee", permissions });

            it("firm admin: module on = allowed, off = refused, permissions irrelevant", () => {
                expect(canUse({ role: "firmAdmin" }, withModule(key, true), key)).toBe(true);
                expect(canUse({ role: "firmAdmin", permissions: [] }, withModule(key, true), key)).toBe(true);
                expect(canUse({ role: "firmAdmin" }, withModule(key, false), key)).toBe(false);
                expect(canUse({ role: "owner" }, withModule(key, true), key)).toBe(true);
            });

            it("employee with explicit permissions: needs module on AND the key", () => {
                expect(canUse(employee([permissionKey]), withModule(key, true), key)).toBe(true);
                expect(canUse(employee([]), withModule(key, true), key)).toBe(false);
                expect(canUse(employee(ALL_EMPLOYEE_PERMISSION_KEYS.filter((k) => k !== permissionKey)), withModule(key, true), key)).toBe(false);
                expect(canUse(employee([permissionKey]), withModule(key, false), key)).toBe(false);
                expect(canUse(employee([]), withModule(key, false), key)).toBe(false);
            });

            it("employee with legacy (undefined) permissions: full access while the module is on", () => {
                expect(canUse(employee(undefined), withModule(key, true), key)).toBe(true);
                expect(canUse(employee(undefined), withModule(key, false), key)).toBe(false);
            });

            it("engineer: governed by module and role, the permission list does not matter", () => {
                expect(canUse({ role: "engineer" }, withModule(key, true), key)).toBe(true);
                expect(canUse({ role: "engineer", permissions: [] }, withModule(key, true), key)).toBe(true);
                expect(canUse({ role: "engineer", permissions: [permissionKey] }, withModule(key, false), key)).toBe(false);
            });
        });
    }
});

describe("canUse: modules without an employee permission key", () => {
    it("admin-only modules (reports, deleted-logs, employees) are closed to employees and engineers", () => {
        expect(adminOnly.sort()).toEqual(["deleted-logs", "employees", "reports"]);
        for (const key of adminOnly) {
            expect(canUse({ role: "firmAdmin" }, withModule(key, true), key)).toBe(true);
            expect(canUse({ role: "employee" }, withModule(key, true), key)).toBe(false);
            expect(canUse({ role: "engineer" }, withModule(key, true), key)).toBe(false);
            expect(canUse({ role: "firmAdmin" }, withModule(key, false), key)).toBe(false);
        }
    });

    it("other modules follow the firm switch for every role", () => {
        for (const key of ["customer-portal", "public-tracking", "engineers", "serial-anchors", "mobile-app", "whatsapp-notifications"] as ModuleKey[]) {
            expect(canUse({ role: "employee", permissions: [] }, withModule(key, true), key)).toBe(true);
            expect(canUse({ role: "employee", permissions: [] }, withModule(key, false), key)).toBe(false);
        }
    });

    it("an employee needs the on-site key for branches too", () => {
        expect(canUse({ role: "employee", permissions: ["on-site"] }, withModule("branches", true), "branches")).toBe(true);
        expect(canUse({ role: "employee", permissions: ["stock"] }, withModule("branches", true), "branches")).toBe(false);
    });
});

describe("isModuleOn", () => {
    it("treats a null or missing requirement as core and honours anyOf", () => {
        const ent = { modules: { stock: true } };
        expect(isModuleOn(ent, null)).toBe(true);
        expect(isModuleOn(ent, undefined)).toBe(true);
        expect(isModuleOn(ent, "stock")).toBe(true);
        expect(isModuleOn(ent, "tally-billing")).toBe(false);
        expect(isModuleOn(ent, { anyOf: ["tally-billing", "stock"] })).toBe(true);
        expect(isModuleOn(ent, { anyOf: ["tally-billing", "contacts"] })).toBe(false);
    });
});

describe("enforceDependencies (resolve-time defence)", () => {
    it("leaves a consistent set alone", () => {
        expect(enforceDependencies(allOn())).toEqual({ modules: allOn(), disabled: [] });
    });

    it("turns off dependants transitively and drops unknown keys", () => {
        const { modules, disabled } = enforceDependencies({ ...allOn(), companies: false, "unknown-key": true });
        // companies off: products, then everything needing products, then what needed those.
        for (const key of ["products", "service-requests", "stock", "on-site", "installation", "branches", "transport-challans", "serial-anchors", "reports", "customer-portal", "engineers"] as ModuleKey[]) {
            expect(modules[key]).toBe(false);
            expect(disabled).toContain(key);
        }
        expect(modules.contacts).toBe(true);
        expect(modules["tally-billing"]).toBe(true);
        expect("unknown-key" in modules).toBe(false);
    });

    it("keeps an anyOf requirement alive while one member stays on", () => {
        const { modules } = enforceDependencies({ ...allOn(), "on-site": false });
        expect(modules.engineers).toBe(true);
        expect(modules.branches).toBe(false);
        expect(modules.installation).toBe(true);
    });
});

describe("permission keys against firm modules (P2.4)", () => {
    const modules = { ...allOn(), "tally-billing": false, stock: false, "transport-challans": false };

    it("effectivePermissionKeys drops keys of off modules and unknown keys", () => {
        expect(effectivePermissionKeys(["tally-billing", "contacts", "bogus"], modules)).toEqual(["contacts"]);
    });

    it("legacy employees (undefined) get every permission key of an on module", () => {
        const keys = effectivePermissionKeys(undefined, modules);
        expect(keys).not.toContain("tally-billing");
        expect(keys).not.toContain("stock");
        expect(keys).toContain("on-site");
        expect(keys).toHaveLength(ALL_EMPLOYEE_PERMISSION_KEYS.length - 3);
    });

    it("the on-site key stays effective while on-site is on even if branches is off", () => {
        expect(effectivePermissionKeys(["on-site"], { ...allOn(), branches: false })).toEqual(["on-site"]);
        expect(effectivePermissionKeys(["on-site"], { ...allOn(), "on-site": false, branches: true })).toEqual(["on-site"]);
        expect(effectivePermissionKeys(["on-site"], { ...allOn(), "on-site": false, branches: false })).toEqual([]);
    });

    it("the engineer on-site-create flag only counts while on-site is on", () => {
        expect(effectivePermissionKeys(["on-site-create"], allOn())).toEqual(["on-site-create"]);
        expect(effectivePermissionKeys(["on-site-create"], { ...allOn(), "on-site": false })).toEqual([]);
    });

    it("disabledPermissionKeys lists requested keys of off modules (400 MODULE_NOT_ENABLED)", () => {
        expect(disabledPermissionKeys(["tally-billing", "contacts", "stock"], modules)).toEqual(["tally-billing", "stock"]);
        expect(disabledPermissionKeys(["contacts"], modules)).toEqual([]);
    });

    it("mergePermissionsOnUpdate = (requested ∩ on) ∪ (previous ∩ off)", () => {
        expect(mergePermissionsOnUpdate(["contacts", "products"], ["tally-billing", "contacts"], modules)!.sort()).toEqual(
            ["contacts", "products", "tally-billing"],
        );
        expect(mergePermissionsOnUpdate([], ["tally-billing", "stock", "contacts"], modules)!.sort()).toEqual(["stock", "tally-billing"]);
        expect(mergePermissionsOnUpdate(["stock"], [], modules)).toEqual([]);
    });

    it("a legacy employee (undefined) keeps the keys of off modules when the clients send only the visible ones", () => {
        const visible = ["contacts", "products"];
        expect(mergePermissionsOnUpdate(visible, undefined, modules)!.sort()).toEqual(["contacts", "products", "stock", "tally-billing", "transport-challans"]);
    });

    it("a legacy employee stays legacy (undefined) when the request covers every key that is on", () => {
        expect(mergePermissionsOnUpdate(effectivePermissionKeys(undefined, modules), undefined, modules)).toBeUndefined();
        expect(mergePermissionsOnUpdate(ALL_EMPLOYEE_PERMISSION_KEYS, undefined, allOn())).toBeUndefined();
    });
});
