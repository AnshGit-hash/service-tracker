// T-150 / US-010: employee permissions x firm modules over HTTP.
//  A) Guard matrix on every route that declares an employee permission: {legacy full access, explicit list with the key, explicit list without}
//     x {module on, module off}. Off module => FEATURE_DISABLED (never the "no permission" text); on => today's behaviour.
//  B) The real employee create/update routes: MODULE_NOT_ENABLED, hidden keys survive an edit, legacy stays legacy.
import path from "node:path";
import { readdirSync, statSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
import { MODULES, MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";
import { matchRoute } from "@/lib/modules/routes";
import { EMPLOYEE_MODULE_PERMISSIONS } from "@/lib/permissions";
import { invalidateAll } from "@/lib/entitlements/cache";
import { call, mkUser, seedWorld, type RouteModule, type World } from "./harness";

let realWithAuth: typeof import("@/lib/handlers/api-handler").withAuth;
let entRoute: RouteModule;
let empRoute: RouteModule;
let empIdRoute: RouteModule;
beforeAll(async () => {
    realWithAuth = (await vi.importActual<typeof import("@/lib/handlers/api-handler")>("@/lib/handlers/api-handler")).withAuth;
    entRoute = (await import("@/app/api/master-admin/firms/[id]/entitlements/route")) as unknown as RouteModule;
    empRoute = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    empIdRoute = (await import("@/app/api/firm-admin/employees/[id]/route")) as unknown as RouteModule;
});
const stub = () => NextResponse.json({ ok: true });

interface Guarded { pathname: string; method: string; roles: string[]; permission: string | string[] }
const guarded: Guarded[] = [];
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const f = path.join(dir, n); return statSync(f).isDirectory() ? walk(f) : n === "route.ts" ? [f] : []; });
let w: World;

beforeAll(async () => {
    for (const file of walk(path.join(process.cwd(), "app", "api")).sort()) {
        const rel = path.relative(path.join(process.cwd(), "app"), path.dirname(file)).split(path.sep);
        const pathname = "/" + rel.map((s) => (/^\[.+\]$/.test(s) ? "sample" : s)).join("/");
        const mod = (await import(/* @vite-ignore */ file)) as Record<string, any>;
        for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
            const g = mod[m]?.__guard;
            if (g?.permission && g.roles.includes("employee")) guarded.push({ pathname, method: m, roles: g.roles, permission: g.permission });
        }
    }
});
beforeEach(async () => { process.env.ENTITLEMENTS_ENFORCEMENT = "on"; w = await seedWorld(); });

const keysOf = (perm: string | string[]) => (Array.isArray(perm) ? perm : [perm]);
async function guardAs(g: Guarded, token: string) {
    const r = await (realWithAuth(stub as never, g.roles as never, g.permission) as any)(new NextRequest(`http://localhost${g.pathname}`, { method: g.method, headers: { cookie: `token=${token}` } }), { params: Promise.resolve({}) });
    return { status: r.status as number, body: await r.json().catch(() => ({})) };
}
const setModules = (modules: Record<string, boolean>) => call(entRoute, "PUT", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { modules } });

describe("A) guard matrix over every permission-guarded route", () => {
    it("there are permission-guarded routes for every permission key", () => {
        const seen = new Set(guarded.flatMap((g) => keysOf(g.permission)));
        for (const p of EMPLOYEE_MODULE_PERMISSIONS) expect(seen.has(p.key), p.key).toBe(true);
    });

    it.each(EMPLOYEE_MODULE_PERMISSIONS.map((p) => p.key))("%s: legacy / with-key / without-key x module on / off", async (key) => {
        const legacy = w.employee;
        const withKey = await mkUser(w.db, "employee", w.firmId, { permissions: [key] });
        const without = await mkUser(w.db, "employee", w.firmId, { permissions: EMPLOYEE_MODULE_PERMISSIONS.map((p) => p.key).filter((k) => k !== key) });
        const routes = guarded.filter((g) => keysOf(g.permission).includes(key));
        const wrong: string[] = [];
        if (MODULES[key as ModuleKey].optIn) expect((await setModules({ [key]: true })).status).toBe(200);

        // module on
        for (const g of routes) {
            const needsOther = keysOf(g.permission).length > 1; // any-of: the "without" user may hold another accepted key
            if ((await guardAs(g, legacy.token)).status !== 200) wrong.push(`on legacy ${g.method} ${g.pathname}`);
            if ((await guardAs(g, withKey.token)).status !== 200) wrong.push(`on with-key ${g.method} ${g.pathname}`);
            const r = await guardAs(g, without.token);
            const expectOk = needsOther && keysOf(g.permission).some((k) => k !== key);
            if (expectOk ? r.status !== 200 : r.status !== 403 || r.body.error !== "Access denied. You do not have permission for this module.") wrong.push(`on without-key ${g.method} ${g.pathname}: ${r.status} ${JSON.stringify(r.body)}`);
        }
        expect(wrong).toEqual([]);

        // module off (with its dependants): refused for the module, whatever the permission list says
        const off = new Set<ModuleKey>([key as ModuleKey, ...enforceDependencies({ ...Object.fromEntries(MODULE_KEYS.map((k) => [k, true])), [key]: false }).disabled]);
        expect((await setModules(Object.fromEntries([...off].map((k) => [k, false])))).status).toBe(200);
        for (const g of routes) {
            const rule = matchRoute(g.pathname, g.method)?.module;
            const keys = rule == null ? [] : typeof rule === "string" ? [rule] : rule.anyOf;
            const affected = keys.length > 0 && keys.every((k) => off.has(k));
            for (const [label, who] of [["legacy", legacy], ["with-key", withKey], ["without-key", without]] as const) {
                const r = await guardAs(g, who.token);
                if (affected) {
                    if (r.status !== 403 || r.body.code !== "FEATURE_DISABLED") wrong.push(`off ${label} ${g.method} ${g.pathname}: ${r.status} ${JSON.stringify(r.body)}`);
                } else if (label !== "without-key" && r.status !== 200) wrong.push(`off(unaffected) ${label} ${g.method} ${g.pathname}: ${r.status}`);
            }
        }
        expect(wrong).toEqual([]);

        // Stored permissions are never rewritten by switching the module off, and work again when it is back on.
        expect((await w.db.collection("users").findOne({ _id: withKey.id }))!.permissions).toEqual([key]);
        expect((await w.db.collection("users").findOne({ _id: legacy.id }))!.permissions).toBeUndefined();
        expect((await setModules(Object.fromEntries([...off].map((k) => [k, true])))).status).toBe(200);
        for (const g of routes) expect((await guardAs(g, withKey.token)).status, `${g.method} ${g.pathname}`).toBe(200);
    }, 120_000);
});

describe("B) employee create/update over HTTP", () => {
    const body = (extra: Record<string, unknown>) => ({ name: "E One", email: `e-${Math.random().toString(36).slice(2)}@lic.test`, phone: "9812345678", password: "Aa1!tester-xyz", ...extra });
    async function turnOff(...keys: ModuleKey[]) {
        const off = new Set<ModuleKey>([...keys, ...keys.flatMap((k) => enforceDependencies({ ...Object.fromEntries(MODULE_KEYS.map((m) => [m, true])), [k]: false }).disabled)]);
        expect((await setModules(Object.fromEntries([...off].map((k) => [k, false])))).status).toBe(200);
    }

    it("granting a key of an off module = 400 MODULE_NOT_ENABLED { keys } (create and update); on-keys accepted", async () => {
        await turnOff("tally-billing");
        const bad = await call(empRoute, "POST", "/api/firm-admin/employees", { token: w.admin.token, body: body({ permissions: ["contacts", "tally-billing"] }) });
        expect(bad.status).toBe(400);
        expect(bad.body).toMatchObject({ code: "MODULE_NOT_ENABLED", keys: ["tally-billing"] });
        const ok = await call(empRoute, "POST", "/api/firm-admin/employees", { token: w.admin.token, body: body({ permissions: ["contacts", "products"] }) });
        expect(ok.status, JSON.stringify(ok.body)).toBe(201);
        const upd = await call(empIdRoute, "PUT", "/x", { token: w.admin.token, params: { id: ok.body._id ?? ok.body.id }, body: { name: "E One", email: ok.body.email, permissions: ["tally-billing"] } });
        expect(upd.status).toBe(400);
        expect(upd.body.code).toBe("MODULE_NOT_ENABLED");
    });

    it("an edit made while a module is off keeps that module's stored key; it works again when the module returns", async () => {
        const created = await call(empRoute, "POST", "/api/firm-admin/employees", { token: w.admin.token, body: body({ permissions: ["contacts", "tally-billing"] }) });
        expect(created.status).toBe(201);
        const id = String(created.body._id ?? created.body.id);
        await turnOff("tally-billing");
        const upd = await call(empIdRoute, "PUT", "/x", { token: w.admin.token, params: { id }, body: { name: "Renamed", email: created.body.email, permissions: ["contacts", "products"] } });
        expect(upd.status, JSON.stringify(upd.body)).toBe(200);
        const stored = (await w.db.collection("users").findOne({ email: created.body.email }))!;
        expect([...stored.permissions].sort()).toEqual(["contacts", "products", "tally-billing"]);
        const listed = await call(empRoute, "GET", "/api/firm-admin/employees", { token: w.admin.token });
        expect(listed.body.find((e: any) => e.email === created.body.email).permissions.sort()).toEqual(["contacts", "products", "tally-billing"]); // GET returns the stored list unchanged
    });

    it("a legacy employee (no list) stays legacy when the picker (visible keys only) is saved unchanged; hidden keys are not dropped", async () => {
        await turnOff("tally-billing");
        const visible = EMPLOYEE_MODULE_PERMISSIONS.map((p) => p.key).filter((k) => k !== "tally-billing" && !MODULES[k as ModuleKey].optIn);
        const upd = await call(empIdRoute, "PUT", "/x", { token: w.admin.token, params: { id: String(w.employee.id) }, body: { name: "Legacy", email: w.employee.email, permissions: visible } });
        expect(upd.status, JSON.stringify(upd.body)).toBe(200);
        expect((await w.db.collection("users").findOne({ _id: w.employee.id }))!.permissions).toBeUndefined(); // still legacy full access
        // Removing one visible key from a legacy employee converts to a list that still carries the hidden key.
        const upd2 = await call(empIdRoute, "PUT", "/x", { token: w.admin.token, params: { id: String(w.employee.id) }, body: { name: "Legacy", email: w.employee.email, permissions: visible.filter((k) => k !== "stock") } });
        expect(upd2.status).toBe(200);
        const stored = (await w.db.collection("users").findOne({ _id: w.employee.id }))!.permissions as string[];
        expect(stored).toContain("tally-billing");
        expect(stored).not.toContain("stock");
    });

    it("firm B's admin cannot edit firm A's employee; employee cannot call the employee routes", async () => {
        const r = await call(empIdRoute, "PUT", "/x", { token: w.otherFirm.admin.token, params: { id: String(w.employee.id) }, body: { name: "Hack", email: "h@lic.test" } });
        expect(r.status).toBeGreaterThanOrEqual(400);
        expect((await w.db.collection("users").findOne({ _id: w.employee.id }))!.name).not.toBe("Hack");
        expect((await call(empRoute, "GET", "/api/firm-admin/employees", { token: w.employee.token })).status).toBe(403);
    });
});
