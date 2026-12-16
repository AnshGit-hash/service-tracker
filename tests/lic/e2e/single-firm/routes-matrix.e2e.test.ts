// T-205: route-by-edition matrix over EVERY app/api route file (real handlers) and the pre-setup gate sweep.
//  1. Where lib/modules/routes.ts says a route does not exist in an edition, the real handler answers 404 EDITION_NOT_AVAILABLE.
//  2. Every pre-R1 route (frozen list) still exists in SaaS and is never edition-masked there.
//  3. Before setup completes on a single-firm install, no API reaches business logic: withAuth routes answer 503 SETUP_REQUIRED.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { matchRoute, type HttpMethod } from "@/lib/modules/routes";
import { PRE_R1_ROUTES } from "../../parity/pre-r1";
import { call, envBegin, envEnd, HOST, mkUser, seedInstall, type Install, type Person, type RouteModule } from "./world";

const METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const ROOT = path.join(process.cwd(), "app/api");

function routeFiles(dir = ROOT): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) return routeFiles(full);
        return entry === "route.ts" ? [full] : [];
    });
}
const files = routeFiles().sort();
const rel = (file: string) => path.relative(process.cwd(), file).split(path.sep).join("/");
const pathnameOf = (file: string) => "/" + path.relative(path.join(process.cwd(), "app"), path.dirname(file)).split(path.sep).join("/").replace(/\[[^\]]+\]/g, "sample");
const usesWithAuth = (file: string) => readFileSync(file, "utf8").includes("withAuth(");

const modules = new Map<string, RouteModule>();
const methodsOf = (file: string) => METHODS.filter((m) => typeof modules.get(file)?.[m] === "function");

beforeAll(async () => {
    for (const file of files) modules.set(file, (await import(/* @vite-ignore */ file)) as unknown as RouteModule);
}, 120_000);

let w: Install;
const people: Record<string, Person> = {};
const quiet = () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
};

describe("inventory", () => {
    it("finds the route files of this checkout", () => {
        expect(files.length).toBeGreaterThanOrEqual(221);
    });
    it("every route file of the frozen pre-R1 list still exists", () => {
        const present = new Set(files.map(rel));
        expect([...PRE_R1_ROUTES].filter((f) => !present.has(f))).toEqual([]);
    });
});

describe("table: which routes exist in which edition", () => {
    it("no pre-R1 route/method is masked out of SaaS; every masked-out-of-SaaS route is a new single-firm route", () => {
        const offenders: string[] = [];
        for (const file of files) {
            for (const method of METHODS) {
                if (typeof modules.get(file)?.[method] !== "function") continue;
                const rule = matchRoute(pathnameOf(file), method);
                if (rule && !rule.editions.includes("saas") && PRE_R1_ROUTES.has(rel(file))) offenders.push(`${method} ${rel(file)}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it("SaaS-only platform routes are exactly: master-admin, cron, transactions, plan-history, licenses, directory", () => {
        const saasOnly = new Set<string>();
        for (const file of files) for (const method of methodsOf(file)) {
            const rule = matchRoute(pathnameOf(file), method);
            if (rule && !rule.editions.includes("single-firm")) saasOnly.add(rel(file).replace(/^app\/api\//, "").split("/").slice(0, 2).join("/"));
        }
        const prefixes = [...saasOnly].map((p) => p.split("/")[0]);
        expect(new Set(prefixes)).toEqual(new Set(["master-admin", "cron", "directory", "firm-admin", "licenses"]));
        expect([...saasOnly].filter((p) => p.startsWith("firm-admin")).sort()).toEqual(["firm-admin/plan-history", "firm-admin/transactions"]);
    });
});

describe.each(["single-firm", "saas"] as const)("edition %s: the real handler agrees with the table", (edition) => {
    beforeEach(async () => {
        envBegin(edition);
        quiet();
        w = await seedInstall(); // a finished install; in SaaS the single-firm bookkeeping is simply ignored
        const db = await (await import("../../../ws/helpers")).getDb();
        if (edition === "saas") {
            await db.collection("users").deleteMany({ role: "owner" });
            people.actor = w.admin;
            people.master = await mkUser("masterAdmin", null, "Master-pass-12345");
        } else {
            people.actor = w.owner;
        }
    });
    afterEach(() => {
        envEnd();
        vi.restoreAllMocks();
    });
    afterAll(() => envEnd());

    it("a route the table hides in this edition answers 404 EDITION_NOT_AVAILABLE (withAuth routes), a route it keeps is not hidden", async () => {
        const hiddenWrong: string[] = [];
        const shownWrong: string[] = [];
        let hidden = 0;
        for (const file of files) {
            if (!usesWithAuth(file)) continue;
            for (const method of methodsOf(file)) {
                const rule = matchRoute(pathnameOf(file), method);
                const route = modules.get(file)!;
                if (rule && !rule.editions.includes(edition)) {
                    hidden++;
                    const r = await call(route, method, pathnameOf(file), { token: people.actor.token, headers: { host: HOST }, body: method === "GET" ? undefined : {} });
                    if (r.status !== 404 || r.body?.code !== "EDITION_NOT_AVAILABLE") hiddenWrong.push(`${method} ${pathnameOf(file)} -> ${r.status} ${JSON.stringify(r.body).slice(0, 80)}`);
                } else if (method === "GET") {
                    const r = await call(route, method, pathnameOf(file), { token: people.actor.token, headers: { host: HOST } });
                    if (r.body?.code === "EDITION_NOT_AVAILABLE") shownWrong.push(`${method} ${pathnameOf(file)}`);
                }
            }
        }
        expect(hidden).toBeGreaterThan(edition === "saas" ? 5 : 25);
        expect(hiddenWrong).toEqual([]);
        expect(shownWrong).toEqual([]);
    }, 120_000);

    it("public (non-withAuth) routes: the ones that must not exist in this edition answer 404", async () => {
        const expect404 =
            edition === "single-firm"
                ? [["GET", "app/api/licenses/status/route.ts"]]
                : [["GET", "app/api/setup/state/route.ts"], ["POST", "app/api/license/recover/route.ts"], ["GET", "app/api/setup/health/route.ts"]];
        for (const [method, rel_] of expect404) {
            const file = path.join(process.cwd(), rel_);
            const r = await call(modules.get(file)!, method, pathnameOf(file), { headers: { host: HOST } });
            expect({ rel_, status: r.status }).toEqual({ rel_, status: 404 });
        }
        // public firm sign-up is a SaaS-only thing
        const register = modules.get(path.join(process.cwd(), "app/api/auth/register/route.ts"))!;
        for (const role of ["firmAdmin", "service-center"]) {
            const r = await call(register, "POST", "/api/auth/register", { headers: { host: HOST }, body: { role, name: "X", email: "x@y.test", phone: "9800000001", password: "Passw0rd-123456" } });
            if (edition === "single-firm") expect({ role, status: r.status, code: r.body?.code }).toEqual({ role, status: 404, code: "EDITION_NOT_AVAILABLE" });
            else expect(r.body?.code).not.toBe("EDITION_NOT_AVAILABLE");
        }
    });

    it("the pre-R1 routes are all still reachable by their roles in this edition (none answers EDITION_NOT_AVAILABLE)", async () => {
        const unreachable: string[] = [];
        for (const file of files) {
            if (!PRE_R1_ROUTES.has(rel(file))) continue;
            for (const method of methodsOf(file)) {
                if (method !== "GET") continue;
                const rule = matchRoute(pathnameOf(file), method);
                if (edition === "saas" || !rule || rule.editions.includes("single-firm")) {
                    const r = await call(modules.get(file)!, method, pathnameOf(file), { token: people.actor.token, headers: { host: HOST } });
                    if (r.body?.code === "EDITION_NOT_AVAILABLE") unreachable.push(`${method} ${pathnameOf(file)}`);
                }
            }
        }
        expect(unreachable).toEqual([]);
    }, 120_000);
});

describe("single-firm, setup NOT finished: the API gate (503 SETUP_REQUIRED), with no registration hook", () => {
    const tokens: Person[] = [];
    beforeEach(async () => {
        envBegin();
        quiet();
        // Setup not complete, and the database even holds accounts of every role (the worst case: planted rows).
        w = await seedInstall({ incomplete: true });
        tokens.length = 0;
        tokens.push(w.owner, w.admin, w.employee, await mkUser("engineer", w.firmId, "Eng-pass-12345"), await mkUser("branchManager", w.firmId, "Br-pass-12345"), await mkUser("masterAdmin", null, "Master-pass-12345"));
    });
    afterEach(() => {
        envEnd();
        vi.restoreAllMocks();
    });
    afterAll(() => envEnd());

    const GATE_OPEN = ["/api/setup", "/api/instance", "/api/health"];

    it("every withAuth route refuses every role: never a handler result", async () => {
        const leaks: string[] = [];
        let calls = 0;
        for (const file of files) {
            if (!usesWithAuth(file)) continue;
            const pathname = pathnameOf(file);
            if (GATE_OPEN.some((p) => pathname === p || pathname.startsWith(`${p}/`))) continue;
            for (const method of methodsOf(file)) {
                for (const person of tokens) {
                    calls++;
                    const r = await call(modules.get(file)!, method, pathname, { token: person.token, headers: { host: HOST }, body: method === "GET" ? undefined : {} });
                    const refusedByGate = r.status === 503 && r.body?.code === "SETUP_REQUIRED";
                    const refusedEarlier = (r.status === 404 && r.body?.code === "EDITION_NOT_AVAILABLE") || (r.status === 403 && /Access denied/.test(r.body?.error ?? "")) || (r.status === 401 && /Account not available/.test(r.body?.error ?? ""));
                    if (!refusedByGate && !refusedEarlier) leaks.push(`${person.role} ${method} ${pathname} -> ${r.status} ${JSON.stringify(r.body).slice(0, 60)}`);
                }
            }
        }
        expect(calls).toBeGreaterThan(1000);
        expect(leaks).toEqual([]);
    }, 180_000);

    it("the gate fails CLOSED when the database cannot answer (no hook registered)", async () => {
        const { resetSetupCache } = await import("@/lib/services/setup.service");
        resetSetupCache();
        const mongo = await import("@/lib/mongodb");
        const spy = vi.spyOn(mongo, "connectToDatabase");
        const real = await mongo.connectToDatabase();
        // The first call (the user lookup) works; the setup check then fails.
        let n = 0;
        spy.mockImplementation(async () => {
            n++;
            if (n === 1) return real;
            throw new Error("database down");
        });
        const r = await call(modules.get(path.join(process.cwd(), "app/api/firm-admin/products/route.ts"))!, "GET", "/api/firm-admin/products", { token: w.admin.token, headers: { host: HOST } });
        spy.mockRestore();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 503, code: "SETUP_REQUIRED" });
    });

    it("the first-run redirect: pages go to /setup, /setup itself and static files do not loop; after completion pages are served", async () => {
        const { proxy } = await import("@/proxy");
        const { NextRequest } = await import("next/server");
        const { resetSetupCache } = await import("@/lib/services/setup.service");
        resetSetupCache();
        for (const p of ["/", "/dashboard", "/login", "/license", "/privacy"]) {
            const res = await proxy(new NextRequest(`https://${HOST}${p}`));
            expect({ p, location: res.headers.get("location") }).toEqual({ p, location: `https://${HOST}/setup` });
        }
        for (const p of ["/setup", "/setup/anything"]) expect((await proxy(new NextRequest(`https://${HOST}${p}`))).headers.get("location")).toBeNull();
        const { getDb } = await import("../../../ws/helpers");
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { setupCompletedAt: new Date() } });
        resetSetupCache();
        expect((await proxy(new NextRequest(`https://${HOST}/dashboard`))).headers.get("location")).toBeNull();
    });
});
