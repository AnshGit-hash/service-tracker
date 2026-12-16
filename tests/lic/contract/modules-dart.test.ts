// T-150 contract: the hand-written Dart constants (smart_care_flutter/lib/core/modules.dart) must equal the server registry
// (lib/modules/registry.ts, lib/permissions.ts). Also guards the mobile wording rule (no plan/price words) in that file.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIMIT_KEYS, MODULES, MODULE_KEYS } from "@/lib/modules/registry";
import { EMPLOYEE_MODULE_PERMISSIONS } from "@/lib/permissions";

const dart = readFileSync(path.join(process.cwd(), "smart_care_flutter/lib/core/modules.dart"), "utf8");

/** The quoted strings of `const List<String> NAME = [ ... ];` in order. */
function stringList(name: string): string[] {
    const match = dart.match(new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\];`));
    if (!match) throw new Error(`${name} not found in modules.dart`);
    return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}
function stringMap(name: string): Record<string, string> {
    const match = dart.match(new RegExp(`${name}\\s*=\\s*\\{([\\s\\S]*?)\\};`));
    if (!match) throw new Error(`${name} not found in modules.dart`);
    return Object.fromEntries([...match[1].matchAll(/'([^']+)':\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
}

describe("Dart modules.dart equals the server registry", () => {
    it("kModuleKeys = MODULE_KEYS, same order", () => {
        expect(stringList("kModuleKeys")).toEqual([...MODULE_KEYS]);
        expect(MODULE_KEYS).toHaveLength(20);
    });
    it("kLimitKeys = LIMIT_KEYS", () => {
        expect(stringList("kLimitKeys")).toEqual([...LIMIT_KEYS]);
    });
    it("kModuleNames = registry names (every module, nothing extra)", () => {
        const names = stringMap("kModuleNames");
        expect(Object.keys(names).sort()).toEqual([...MODULE_KEYS].sort());
        // Known, cosmetic differences (Dart uses the shorter label). Anything else drifting fails.
        const KNOWN_SHORTER = new Set(["service-requests", "public-tracking"]);
        for (const key of MODULE_KEYS) {
            if (KNOWN_SHORTER.has(key)) expect(MODULES[key].name.startsWith(names[key]), key).toBe(true);
            else expect(names[key], key).toBe(MODULES[key].name);
        }
    });
    it("kEmployeePermissionModules = EMPLOYEE_MODULE_PERMISSIONS (keys, labels, order)", () => {
        const pairs = [...dart.match(/kEmployeePermissionModules\s*=\s*\[([\s\S]*?)\];/)![1].matchAll(/\('([^']+)',\s*'([^']+)'\)/g)].map((m) => ({ key: m[1], label: m[2] }));
        expect(pairs).toEqual(EMPLOYEE_MODULE_PERMISSIONS.map((p) => ({ key: p.key, label: p.label })));
    });
    it("every employee permission key is a module key whose registry permissionKey is itself", () => {
        for (const p of EMPLOYEE_MODULE_PERMISSIONS) expect(MODULES[p.key as (typeof MODULE_KEYS)[number]]?.permissionKey, p.key).toBe(p.key);
    });
    it("kAdminOnlyModules = registry adminOnly modules", () => {
        const set = [...dart.match(/kAdminOnlyModules\s*=\s*\{([\s\S]*?)\};/)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
        expect(set).toEqual(MODULE_KEYS.filter((k) => MODULES[k].adminOnly).sort());
    });
    it("no plan or price wording in the Dart module names (store policy)", () => {
        expect(Object.values(stringMap("kModuleNames")).join(" ")).not.toMatch(/\b(plan|price|pricing|upgrade|subscription|premium)\b/i);
    });
});
