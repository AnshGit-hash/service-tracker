// T-150 / US-003: every dependency rule of the registry, through the real master-admin APIs (firm override, plan create/update,
// apply-template). Broken sets are refused with 422 MODULE_DEPENDENCY { missing, dependants } and nothing is written.
import { beforeEach, describe, expect, it, beforeAll } from "vitest";
import { MODULES, MODULE_KEYS, type ModuleKey, type Requirement } from "@/lib/modules/registry";
import { enforceDependencies } from "@/lib/modules/access";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { call, seedWorld, type RouteModule, type World } from "./harness";

let entRoute: RouteModule;
let applyRoute: RouteModule;
let plansRoute: RouteModule;
let planRoute: RouteModule;
let meRoute: RouteModule;
beforeAll(async () => {
    entRoute = (await import("@/app/api/master-admin/firms/[id]/entitlements/route")) as unknown as RouteModule;
    applyRoute = (await import("@/app/api/master-admin/firms/[id]/entitlements/apply-template/route")) as unknown as RouteModule;
    plansRoute = (await import("@/app/api/master-admin/plans/route")) as unknown as RouteModule;
    planRoute = (await import("@/app/api/master-admin/plans/[id]/route")) as unknown as RouteModule;
    meRoute = (await import("@/app/api/me/entitlements/route")) as unknown as RouteModule;
});

let w: World;
const allOn = () => Object.fromEntries(MODULE_KEYS.map((k) => [k, true])) as Record<ModuleKey, boolean>;
const put = (modules: Partial<Record<ModuleKey, boolean>>) => call(entRoute, "PUT", `/api/master-admin/firms/${w.firmId}/entitlements`, { token: w.master.token, params: { id: String(w.firmId) }, body: { modules } });
const names = (r: Requirement) => (typeof r === "string" ? [r] : r.anyOf);

beforeEach(async () => { process.env.ENTITLEMENTS_ENFORCEMENT = "on"; w = await seedWorld(); });

describe("US-003: turning a required module off", () => {
    const rules = MODULE_KEYS.flatMap((m) => MODULES[m].requires.map((r) => ({ m, r })));
    it("registry has hard dependency rules to test", () => expect(rules.length).toBeGreaterThanOrEqual(23));

    it.each(rules.map((x) => [x.m, JSON.stringify(x.r), x] as const))("%s requires %s", async (_m, _r, { m, r }) => {
        // Violate the rule starting from a valid set: switch off every member of the requirement, keep the dependant on.
        const off = names(r);
        const broken = await put(Object.fromEntries(off.map((k) => [k, false])));
        expect(broken.status, JSON.stringify(broken.body)).toBe(422);
        expect(broken.body.code).toBe("MODULE_DEPENDENCY");
        expect(broken.body.error).toBe("These modules depend on each other.");
        // The dependant that needs the requirement is named, with the module it needs it for.
        const dependantNames = (broken.body.dependants ?? []).flatMap((d: any) => [d.module, ...(d.requiredBy ?? [])]);
        const missingNames = (broken.body.missing ?? []).map((x: any) => x.module);
        expect([...dependantNames, ...missingNames]).toContain(m);
        // Nothing was written: modules are all still on, and the version did not move.
        invalidateAll();
        const ent = await getEntitlements(String(w.firmId));
        expect(MODULE_KEYS.filter((k) => !ent.modules[k] && !MODULES[k].optIn)).toEqual([]);
        expect((await w.db.collection("entitlementAudit").countDocuments({ firmId: w.firmId, action: "module.set" }))).toBe(0);
        // Turning off the dependant together with it is accepted (the "turn these off too" path) when nothing else needs it.
        const cascade = enforceDependencies({ ...allOn(), ...Object.fromEntries(off.map((k) => [k, false])) });
        const ok = await put({ ...Object.fromEntries(off.map((k) => [k, false])), ...Object.fromEntries(cascade.disabled.map((k) => [k, false])) });
        expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    });
});

describe("US-003: turning a module on without what it needs", () => {
    it.each(MODULE_KEYS.filter((m) => MODULES[m].requires.length > 0))("%s on while a requirement is off -> 422 with `missing`", async (m) => {
        const requirement = MODULES[m].requires[0];
        const dropped = new Set<ModuleKey>([...names(requirement), m, ...enforceDependencies({ ...allOn(), ...Object.fromEntries(names(requirement).map((k) => [k, false])) }).disabled]);
        expect((await put(Object.fromEntries([...dropped].map((k) => [k, false])))).status).toBe(200);
        const r = await put({ [m]: true });
        expect(r.status, JSON.stringify(r.body)).toBe(422);
        expect(r.body.code).toBe("MODULE_DEPENDENCY");
        expect(r.body.missing.some((x: any) => x.module === m)).toBe(true);
    });

    it("anyOf (engineers needs on-site or installation): one of the two is enough, neither is refused", async () => {
        expect((await put({ "on-site": false, branches: false })).status).toBe(200); // installation still on: engineers stays valid
        const noneLeft = await put({ installation: false });
        expect(noneLeft.status).toBe(422);
        expect(noneLeft.body.code).toBe("MODULE_DEPENDENCY");
    });
});

describe("US-003: templates and apply-template follow the same rule", () => {
    const baseLimits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
    it("creating a plan with a broken set is refused; a valid one is created", async () => {
        const broken = { ...allOn(), contacts: false };
        const r = await call(plansRoute, "POST", "/api/master-admin/plans", { token: w.master.token, body: { key: "qa-broken", name: "QA broken", modules: broken, limits: baseLimits, lifecycle: { graceDays: 5, readOnlyDays: 30 } } });
        expect(r.status).toBe(422);
        expect(r.body.code).toBe("MODULE_DEPENDENCY");
        expect(await w.db.collection("planTemplates").countDocuments({ key: "qa-broken" })).toBe(0);
        const good = await call(plansRoute, "POST", "/api/master-admin/plans", { token: w.master.token, body: { key: "qa-good", name: "QA good", modules: allOn(), limits: baseLimits, lifecycle: { graceDays: 5, readOnlyDays: 30 } } });
        expect(good.status, JSON.stringify(good.body)).toBe(201);
    });
    it("updating a plan into a broken set is refused", async () => {
        const created = await call(plansRoute, "POST", "/api/master-admin/plans", { token: w.master.token, body: { key: "qa-upd", name: "QA upd", modules: allOn(), limits: baseLimits, lifecycle: { graceDays: 5, readOnlyDays: 30 } } });
        const r = await call(planRoute, "PUT", `/api/master-admin/plans/${created.body.plan.id}`, { token: w.master.token, params: { id: created.body.plan.id }, body: { modules: { companies: false }, applyTo: "new-only" } });
        expect(r.status).toBe(422);
        expect(r.body.code).toBe("MODULE_DEPENDENCY");
    });
    it("apply-template of an archived plan = 422 without a code; an unknown plan = 404; the Legacy reset works", async () => {
        const created = await call(plansRoute, "POST", "/api/master-admin/plans", { token: w.master.token, body: { key: "qa-arch", name: "QA arch", modules: allOn(), limits: baseLimits, lifecycle: { graceDays: 5, readOnlyDays: 30 } } });
        const archive = (await import("@/app/api/master-admin/plans/[id]/archive/route")) as unknown as RouteModule;
        expect((await call(archive, "POST", "/x", { token: w.master.token, params: { id: created.body.plan.id } })).status).toBe(200);
        const archived = await call(applyRoute, "POST", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { templateKey: "qa-arch", clearOverrides: true } });
        expect(archived.status).toBe(422);
        expect(archived.body.code).toBeUndefined();
        expect((await call(applyRoute, "POST", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { templateKey: "nope", clearOverrides: true } })).status).toBe(404);
        await put({ stock: false, "transport-challans": false, branches: false });
        const reset = await call(applyRoute, "POST", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { templateKey: "legacy-advanced", clearOverrides: true } });
        expect(reset.status, JSON.stringify(reset.body)).toBe(200);
        expect(Object.values(reset.body.modules).filter(Boolean).length).toBeGreaterThanOrEqual(19);
    });
});

describe("US-003 resolve-time defence: an inconsistent stored set", () => {
    it("the dependant is switched off in the effective view, nothing is written to the firm", async () => {
        const stored = { ...allOn(), contacts: false };
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: stored, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: [], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } } });
        invalidateAll();
        const me = await call(meRoute, "GET", "/api/me/entitlements", { token: w.admin.token });
        expect(me.body.modules.contacts).toBe(false);
        expect(me.body.modules["service-requests"]).toBe(false); // needs contacts
        expect(me.body.modules.stock).toBe(false);               // needs contacts
        const after = await w.db.collection("firms").findOne({ _id: w.firmId });
        expect(after!.entitlements.modules["service-requests"]).toBe(true); // stored value untouched
    });
});
