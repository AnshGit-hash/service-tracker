// lib/modules/access.ts
// Pure access functions shared by the server guard, the resolver, the web and the employee
// permission screens (docs/ARCHITECTURE.md P2.1, P2.4). No database access.

import { ALL_EMPLOYEE_PERMISSION_KEYS, hasModuleAccess } from "@/lib/permissions";
import { MODULE_KEYS, MODULES, type ModuleKey, type Requirement, type Role } from "./registry";

/** Module switches as stored or resolved. Keys that are not in the registry are ignored everywhere. */
export type ModuleFlags = Partial<Record<string, boolean>>;

export interface MissingRequirement {
    /** The module that is on ... */
    module: ModuleKey;
    /** ... but this requirement is not met. */
    requires: Requirement;
}

export interface Dependant {
    /** A module that is off ... */
    module: ModuleKey;
    /** ... and these modules that are on need it. Turn them off too, or turn `module` on. */
    requiredBy: ModuleKey[];
}

export interface ModuleSetValidation {
    ok: boolean;
    missing: MissingRequirement[];
    dependants: Dependant[];
}

export interface AccessSubject {
    role: Role;
    /** Employee permission keys. `undefined` = legacy employee with full access. */
    permissions?: string[];
}

/** Permission flags that are not module keys but only count while a module is on. */
const FLAG_PERMISSION_MODULE: Record<string, ModuleKey> = { "on-site-create": "on-site" };

const FIRM_ADMIN_ROLES: readonly Role[] = ["masterAdmin", "owner", "firmAdmin"];

function isOn(modules: ModuleFlags, key: ModuleKey): boolean {
    return modules[key] === true;
}

/** True when the requirement is satisfied. `anyOf` needs at least one listed module on. */
export function isRequirementMet(modules: ModuleFlags, requirement: Requirement): boolean {
    if (typeof requirement === "string") return isOn(modules, requirement);
    return requirement.anyOf.some((key) => isOn(modules, key));
}

/** The route-table answer for "may this firm use it": `null` / `undefined` = core (always allowed). */
export function isModuleOn(ent: { modules: ModuleFlags }, requirement: Requirement | null | undefined): boolean {
    return requirement == null || isRequirementMet(ent.modules, requirement);
}

/** Checks a whole module set against the dependency table (US-003). Used by every write path. */
export function validateModuleSet(modules: ModuleFlags): ModuleSetValidation {
    const missing: MissingRequirement[] = [];
    const requiredBy = new Map<ModuleKey, Set<ModuleKey>>();
    for (const key of MODULE_KEYS) {
        if (!isOn(modules, key)) continue;
        for (const requirement of MODULES[key].requires) {
            if (isRequirementMet(modules, requirement)) continue;
            missing.push({ module: key, requires: requirement });
            const needed = typeof requirement === "string" ? [requirement] : requirement.anyOf;
            for (const target of needed) {
                requiredBy.set(target, (requiredBy.get(target) ?? new Set()).add(key));
            }
        }
    }
    const dependants = MODULE_KEYS.filter((key) => requiredBy.has(key)).map((key) => ({
        module: key,
        requiredBy: MODULE_KEYS.filter((other) => requiredBy.get(key)!.has(other)),
    }));
    return { ok: missing.length === 0, missing, dependants };
}

/**
 * Resolve-time defence (P2.1.3): turns off every module whose requirements are not met, until the set is
 * stable. Returns a full flag map (unknown keys dropped) and the modules it switched off. Never writes.
 */
export function enforceDependencies(modules: ModuleFlags): { modules: Record<ModuleKey, boolean>; disabled: ModuleKey[] } {
    const result = Object.fromEntries(MODULE_KEYS.map((key) => [key, isOn(modules, key)])) as Record<ModuleKey, boolean>;
    const disabled: ModuleKey[] = [];
    let changed = true;
    while (changed) {
        changed = false;
        for (const key of MODULE_KEYS) {
            if (result[key] && !MODULES[key].requires.every((requirement) => isRequirementMet(result, requirement))) {
                result[key] = false;
                disabled.push(key);
                changed = true;
            }
        }
    }
    return { modules: result, disabled };
}

/**
 * canUse = firm module on AND role allowed AND (employee permission, when the role is an employee). US-010.
 * Role surfaces (which tab an engineer sees) stay with the dashboards; this answers module and permission only.
 * Modules without a permission key and flagged `adminOnly` are for admins/owners only, as the routes are today.
 */
export function canUse(user: AccessSubject, ent: { modules: ModuleFlags }, key: ModuleKey): boolean {
    if (!isOn(ent.modules, key)) return false;
    if (FIRM_ADMIN_ROLES.includes(user.role)) return true;
    const def = MODULES[key];
    if (def.adminOnly) return false;
    if (user.role !== "employee" || !def.permissionKey) return true;
    return hasModuleAccess(user.permissions, def.permissionKey);
}

/** Modules a permission key belongs to: a key is effective while any of them is on. */
function modulesOfPermissionKey(permissionKey: string): ModuleKey[] {
    const flagModule = FLAG_PERMISSION_MODULE[permissionKey];
    if (flagModule) return [flagModule];
    return MODULE_KEYS.filter((key) => MODULES[key].permissionKey === permissionKey);
}

function isPermissionKeyOn(modules: ModuleFlags, permissionKey: string): boolean {
    return modulesOfPermissionKey(permissionKey).some((key) => isOn(modules, key));
}

/**
 * The permission keys that have an effect: the stored list filtered to keys whose module is on.
 * `undefined` (legacy full access) yields every employee permission key whose module is on, which is also
 * the list a picker may offer. Unknown keys are dropped.
 */
export function effectivePermissionKeys(permissions: string[] | undefined, modules: ModuleFlags): string[] {
    const source = permissions ?? ALL_EMPLOYEE_PERMISSION_KEYS;
    return source.filter((key) => modulesOfPermissionKey(key).length > 0 && isPermissionKeyOn(modules, key));
}

/** Requested keys that belong to an off module: refused with 400 MODULE_NOT_ENABLED (P2.4). */
export function disabledPermissionKeys(requested: string[], modules: ModuleFlags): string[] {
    return requested.filter((key) => modulesOfPermissionKey(key).length > 0 && !isPermissionKeyOn(modules, key));
}

/**
 * Stored list after an edit: `(requested ∩ on keys) ∪ (previous ∩ off keys)`, so hidden keys survive an edit made
 * while they were invisible (P2.4). `previous === undefined` (legacy full access) counts as every key: the clients only
 * send the visible keys, so the keys of off modules must be kept. Returns `undefined` when the employee is legacy and the
 * request covers every key that is on, meaning "unchanged": legacy full access stays legacy full access.
 */
export function mergePermissionsOnUpdate(requested: string[], previous: string[] | undefined, modules: ModuleFlags): string[] | undefined {
    const offKeys = (previous ?? ALL_EMPLOYEE_PERMISSION_KEYS).filter((key) => modulesOfPermissionKey(key).length > 0 && !isPermissionKeyOn(modules, key));
    const applied = requested.filter((key) => isPermissionKeyOn(modules, key));
    if (previous === undefined && effectivePermissionKeys(undefined, modules).every((key) => applied.includes(key))) return undefined;
    return [...new Set([...applied, ...offKeys])];
}
