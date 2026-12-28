// T-150 / US-001, US-002, US-003: every module off and on through the REAL master-admin API, for every firm role, over every
// guarded route. With ENTITLEMENTS_ENFORCEMENT=on a route of an off module answers 403 { code: FEATURE_DISABLED, module }.
// Records are kept and reappear. In shadow nothing is refused and "would-deny" is logged.
//
// The guard is exercised by the real withAuth wrapped around a stub handler (the route's own declared roles and permission
// are recorded from the real route modules): a refusal happens before any handler code runs, so this is the real HTTP
// decision of every route without needing every service's fixtures.

import path from "node:path";
import { readdirSync, statSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/handlers/api-handler", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/handlers/api-handler")>();
    return {
        ...actual,
        withAuth: (handler: unknown, roles: string[], permission?: unknown, options?: unknown) => {
            const real = (actual.withAuth as any)(handler, roles, permission, options);
            Object.assign(real, { __guard: { roles, permission, options } });
            return real;
        },
    };
});

import { enforceDependencies } from "@/lib/modules/access";
import { MODULES, MODULE_KEYS, type ModuleKey, type Requirement } from "@/lib/modules/registry";
import { matchRoute } from "@/lib/modules/routes";
import { isNewSingleFirmOnlyRoute } from "../parity/pre-r1";
import { invalidateAll } from "@/lib/entitlements/cache";
import { call, seedWorld, type RouteModule, type World } from "./harness";

let realWithAuth: typeof import("@/lib/handlers/api-handler").withAuth;
let entitlementsRoute: RouteModule;
let meRoute: RouteModule;
let contactsRoute: RouteModule;
let employeesRoute: RouteModule;
let engineersRoute: RouteModule;
beforeAll(async () => {
    realWithAuth = (await vi.importActual<typeof import("@/lib/handlers/api-handler")>("@/lib/handlers/api-handler")).withAuth;
    entitlementsRoute = (await import("@/app/api/master-admin/firms/[id]/entitlements/route")) as unknown as RouteModule;
    meRoute = (await import("@/app/api/me/entitlements/route")) as unknown as RouteModule;
    contactsRoute = (await import("@/app/api/firm-admin/contacts/route")) as unknown as RouteModule;
    employeesRoute = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    engineersRoute = (await import("@/app/api/firm-admin/engineers/route")) as unknown as RouteModule;
});

interface Guarded { file: string; pathname: string; method: string; roles: string[]; permission: unknown; options: unknown }
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const guarded: Guarded[] = [];
function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((n) => { const f = path.join(dir, n); return statSync(f).isDirectory() ? walk(f) : n === "route.ts" ? [f] : []; });
}

let world: World;
const FIRM_ROLES = ["firmAdmin", "employee", "engineer", "branchManager"] as const;
const stub = () => NextResponse.json({ ok: true });

async function guardCall(g: Guarded, token: string, extraHeaders: Record<string, string> = {}, bearer = false) {
    const guard = realWithAuth(stub as never, g.roles as never, g.permission as never, g.options as never);
    const headers: Record<string, string> = { ...extraHeaders };
    headers[bearer ? "authorization" : "cookie"] = bearer ? `Bearer ${token}` : `token=${token}`;
    const response = await (guard as any)(new NextRequest(`http://localhost${g.pathname}`, { method: g.method, headers }), { params: Promise.resolve({}) });
    return { status: response.status as number, body: await response.json().catch(() => ({})), version: response.headers.get("X-SC-Entitlements-Version") };
}
const tokenOf = (role: string) => ({ firmAdmin: world.admin, employee: world.employee, engineer: world.engineer, branchManager: world.branchManager } as Record<string, { token: string }>)[role].token;
const keysOf = (req: Requirement | null | undefined): ModuleKey[] => (req == null ? [] : typeof req === "string" ? [req] : req.anyOf);

async function putModules(modules: Partial<Record<ModuleKey, boolean>>) {
    return call(entitlementsRoute, "PUT", `/api/master-admin/firms/${world.firmId}/entitlements`, { token: world.master.token, params: { id: String(world.firmId) }, body: { modules } });
}

beforeAll(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    for (const file of walk(path.join(process.cwd(), "app", "api")).sort()) {
        const relative = path.relative(path.join(process.cwd(), "app"), path.dirname(file)).split(path.sep);
        const pathname = "/" + relative.map((s) => (/^\[.+\]$/.test(s) ? "sample" : s)).join("/");
        const mod = (await import(/* @vite-ignore */ file)) as Record<string, any>;
        // Routes that are new in R2 and single-firm only (404 in SaaS) are covered by edition-guard.test.ts. A pre-R1 route is never skipped.
        for (const method of METHODS) if (mod[method]?.__guard && !isNewSingleFirmOnlyRoute(path.relative(process.cwd(), file), pathname, method)) guarded.push({ file, pathname, method, ...mod[method].__guard });
    }
    world = await seedWorld();
}, 120_000);
beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    await world.db.collection("firms").updateOne({ _id: world.firmId }, { $unset: { entitlements: "", plan: "" } });
    invalidateAll();
    // The matrix starts with everything on; an opt-in module is off until it is switched on.
    await putModules(Object.fromEntries(MODULE_KEYS.filter((k) => MODULES[k].optIn).map((k) => [k, true])));
});
afterAll(() => { delete process.env.ENTITLEMENTS_ENFORCEMENT; });

describe("US-001: every module, off then on, for every firm role (enforcement on)", () => {
    it.each(MODULE_KEYS)("%s", async (moduleKey) => {
        const offSet = new Set<ModuleKey>([moduleKey, ...enforceDependencies({ ...Object.fromEntries(MODULE_KEYS.map((k) => [k, true])), [moduleKey]: false }).disabled]);
        const turnOff = Object.fromEntries([...offSet].map((k) => [k, false]));

        // The master admin switches it off. The change is visible at once on this node (no cache wait).
        const switched = await putModules(turnOff);
        expect(switched.status, JSON.stringify(switched.body)).toBe(200);
        const me = await call(meRoute, "GET", "/api/me/entitlements", { token: world.admin.token });
        expect(me.status).toBe(200);
        for (const k of MODULE_KEYS) expect(me.body.modules[k], `${k} in /api/me/entitlements`).toBe(!offSet.has(k));
        expect(me.headers.get("X-SC-Entitlements-Version")).toBe(me.body.version);

        const wrong: string[] = [];
        let refusalsChecked = 0;
        let allowedChecked = 0;
        for (const g of guarded) {
            const rule = matchRoute(g.pathname, g.method);
            const requirement = g.options && (g.options as any).module !== undefined ? (g.options as any).module : rule?.module;
            const keys = keysOf(requirement);
            const affected = keys.length > 0 && keys.every((k) => offSet.has(k));
            for (const role of FIRM_ROLES) {
                if (!g.roles.includes(role)) continue;
                if (rule?.exempt) continue;
                const loginModuleOff = (role === "employee" && offSet.has("employees")) || (role === "engineer" && offSet.has("engineers")) || (role === "branchManager" && offSet.has("branches"));
                const result = await guardCall(g, tokenOf(role));
                const label = `${g.method} ${g.pathname} as ${role}`;
                if (affected || loginModuleOff) {
                    refusalsChecked++;
                    if (result.status !== 403 || result.body.code !== "FEATURE_DISABLED" || !offSet.has(result.body.module)) {
                        wrong.push(`${label}: expected 403 FEATURE_DISABLED(${[...offSet].join("|")}), got ${result.status} ${JSON.stringify(result.body)}`);
                    }
                } else {
                    allowedChecked++;
                    // Not affected by this switch: must not be refused for module reasons (a role/permission 403 never happens for legacy employees here).
                    if (result.status !== 200) wrong.push(`${label}: expected allowed, got ${result.status} ${JSON.stringify(result.body)}`);
                }
            }
        }
        expect(wrong.slice(0, 25)).toEqual([]);
        // public-tracking and whatsapp-notifications have no guarded route (they act through guardPublic / services: other e2e files).
        if (!["public-tracking", "whatsapp-notifications", "mobile-app"].includes(moduleKey)) expect(refusalsChecked, `routes refused for ${moduleKey}`).toBeGreaterThan(0);
        expect(allowedChecked).toBeGreaterThan(20);

        // The stable error text and code.
        const sample = guarded.find((g) => keysOf(matchRoute(g.pathname, g.method)?.module).length > 0 && keysOf(matchRoute(g.pathname, g.method)?.module).every((k) => offSet.has(k)) && g.roles.includes("firmAdmin"));
        if (sample) {
            const r = await guardCall(sample, world.admin.token);
            expect(r.body).toMatchObject({ code: "FEATURE_DISABLED", error: "This feature is not available for your organization. Please contact your administrator." });
            expect(r.version).toBe(me.body.version); // refusals carry the entitlements version header too (P2.3.1)
        }

        // /api/me/entitlements is never refused for module reasons.
        expect((await call(meRoute, "GET", "/api/me/entitlements", { token: world.employee.token })).status).toBe(200);

        // Switch back on: everything is allowed again.
        const restored = await putModules(Object.fromEntries([...offSet].map((k) => [k, true])));
        expect(restored.status, JSON.stringify(restored.body)).toBe(200);
        const stillWrong: string[] = [];
        for (const g of guarded) {
            for (const role of FIRM_ROLES) {
                if (!g.roles.includes(role) || matchRoute(g.pathname, g.method)?.exempt) continue;
                const result = await guardCall(g, tokenOf(role));
                if (result.status !== 200) stillWrong.push(`${g.method} ${g.pathname} as ${role}: ${result.status} ${JSON.stringify(result.body)}`);
            }
        }
        expect(stillWrong.slice(0, 15)).toEqual([]);
    }, 300_000);
});

describe("US-001: records are kept and reappear when the module is switched back on", () => {
    it("contacts, employees and engineers: data untouched while off, listed again after on (real GET routes)", async () => {
        const { db, firmId } = world;
        const contact = await db.collection("contacts").insertOne({ firmId, name: "Kept Contact", phone: "9811111111", type: "customer", email: "", address: "x", createdAt: new Date() });
        const before = { contacts: await db.collection("contacts").countDocuments({ firmId }), users: await db.collection("users").countDocuments({ firmId }) };

        // contacts has many dependants; turn all of them off with it (the API refuses otherwise, see US-003).
        const off = new Set<ModuleKey>(["contacts", ...enforceDependencies({ ...Object.fromEntries(MODULE_KEYS.map((k) => [k, true])), contacts: false }).disabled, "employees", "engineers"]);
        // engineers is required by on-site/installation: it is already in the cascade or must go with them; derive the full set.
        let set = enforceDependencies({ ...Object.fromEntries(MODULE_KEYS.map((k) => [k, true])), contacts: false, employees: false, engineers: false });
        for (const k of set.disabled) off.add(k);
        expect((await putModules(Object.fromEntries([...off].map((k) => [k, false])))).status).toBe(200);

        const listContacts = await call(contactsRoute, "GET", "/api/firm-admin/contacts", { token: world.admin.token });
        expect(listContacts.status).toBe(403);
        expect(listContacts.body.code).toBe("FEATURE_DISABLED");
        expect((await call(employeesRoute, "GET", "/api/firm-admin/employees", { token: world.admin.token })).body.module).toBe("employees");
        expect((await call(engineersRoute, "GET", "/api/firm-admin/engineers", { token: world.admin.token })).body.module).toBe("engineers");
        // The employee account itself cannot sign in to firm APIs while the Employees module is off (P2.3.1 login roles).
        expect((await call(meRoute, "GET", "/api/me/entitlements", { token: world.employee.token })).status).toBe(200);

        expect(await db.collection("contacts").countDocuments({ firmId })).toBe(before.contacts);
        expect(await db.collection("users").countDocuments({ firmId })).toBe(before.users);
        expect(await db.collection("users").countDocuments({ firmId, status: { $ne: "active" } })).toBe(0); // switching a module never changes users

        expect((await putModules(Object.fromEntries([...off].map((k) => [k, true])))).status).toBe(200);
        const again = await call(contactsRoute, "GET", "/api/firm-admin/contacts", { token: world.admin.token });
        expect(again.status).toBe(200);
        expect(JSON.stringify(again.body)).toContain("Kept Contact");
        void contact;
        expect((await call(employeesRoute, "GET", "/api/firm-admin/employees", { token: world.admin.token })).status).toBe(200);
        expect((await call(engineersRoute, "GET", "/api/firm-admin/engineers", { token: world.admin.token })).status).toBe(200);
    });
});

describe("US-001: Bearer (mobile) access follows the mobile-app module", () => {
    it("mobile-app off refuses Bearer requests of firm roles with FEATURE_DISABLED(mobile-app); the web cookie still works", async () => {
        expect((await putModules({ "mobile-app": false })).status).toBe(200);
        const g = guarded.find((x) => x.pathname === "/api/notifications" && x.method === "GET")!;
        for (const role of FIRM_ROLES) {
            if (!g.roles.includes(role)) continue;
            const mobile = await guardCall(g, tokenOf(role), {}, true);
            expect(mobile.status, role).toBe(403);
            expect(mobile.body).toMatchObject({ code: "FEATURE_DISABLED", module: "mobile-app" });
            expect((await guardCall(g, tokenOf(role))).status, `${role} web`).toBe(200);
        }
        expect((await putModules({ "mobile-app": true })).status).toBe(200);
        expect((await guardCall(g, world.admin.token, {}, true)).status).toBe(200);
    });
});

describe("shadow mode: nothing is refused, would-deny is logged", () => {
    it("module off + shadow = the request proceeds and one would-deny line names code, firm, route", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        expect((await putModules({ stock: false, "transport-challans": false, branches: false })).status).toBe(200);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const g = guarded.find((x) => x.pathname === "/api/stock" && x.method === "GET")!;
        const result = await guardCall(g, world.admin.token);
        const lines = warn.mock.calls.map((c) => String(c[0]));
        warn.mockRestore();
        expect(result.status).toBe(200);
        expect(lines.some((l) => l.includes("[entitlements] would-deny code=FEATURE_DISABLED") && l.includes(`firm=${world.firmId}`) && l.includes("route=/api/stock"))).toBe(true);
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        const off = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect((await guardCall(g, world.admin.token)).status).toBe(200);
        expect(off.mock.calls.filter((c) => String(c[0]).includes("would-deny"))).toHaveLength(0);
        off.mockRestore();
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        expect((await guardCall(g, world.admin.token)).status).toBe(403);
        await putModules({ stock: true, "transport-challans": true, branches: true });
    });
});

describe("US-001: cross-firm isolation of the switch", () => {
    it("turning a module off for firm A does not touch firm B", async () => {
        expect((await putModules({ reports: false })).status).toBe(200);
        const g = guarded.find((x) => x.pathname.startsWith("/api/firm-admin/reports") && x.method === "GET")!;
        expect((await guardCall(g, world.admin.token)).status).toBe(403);
        expect((await guardCall(g, world.otherFirm.admin.token)).status).toBe(200);
        await putModules({ reports: true });
    });
});

describe("registry sanity used by the matrix", () => {
    it("every module has at least one guarded route or a login/mobile role (otherwise a switch would do nothing)", () => {
        const withRoutes = new Set<ModuleKey>();
        for (const g of guarded) for (const k of keysOf(matchRoute(g.pathname, g.method)?.module)) withRoutes.add(k);
        const without = MODULE_KEYS.filter((k) => !withRoutes.has(k) && !MODULES[k].loginRoles?.length && k !== "mobile-app");
        // public-tracking / whatsapp-notifications / customer-portal act through guardPublic and services, covered in the other e2e files.
        expect(without.sort()).toEqual(["public-tracking", "whatsapp-notifications"].sort());
    });
});
