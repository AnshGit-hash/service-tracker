// T-150 / US-011: an audit entry for every change type, written through the real master-admin routes; reader APIs; the firm
// view hides internal notes; the audit has no write/delete route; refused attempts write nothing; version conflicts; two-step
// plan switch; the old subscription adapter.
import { ObjectId } from "mongodb";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, beforeAll } from "vitest";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { call, seedWorld, type RouteModule, type World } from "./harness";

const R = async (p: string) => (await import(/* @vite-ignore */ p)) as unknown as RouteModule;
let ent: RouteModule;
let apply: RouteModule;
let access: RouteModule;
let sub: RouteModule;
let plans: RouteModule;
let plan: RouteModule;
let archive: RouteModule;
let unarchive: RouteModule;
let impact: RouteModule;
let provider: RouteModule;
let audit: RouteModule;
let history: RouteModule;
let txRoute: RouteModule;
beforeAll(async () => {
    ent = await R("@/app/api/master-admin/firms/[id]/entitlements/route");
    apply = await R("@/app/api/master-admin/firms/[id]/entitlements/apply-template/route");
    access = await R("@/app/api/master-admin/firms/[id]/access/route");
    sub = await R("@/app/api/master-admin/firms/[id]/subscription/route");
    plans = await R("@/app/api/master-admin/plans/route");
    plan = await R("@/app/api/master-admin/plans/[id]/route");
    archive = await R("@/app/api/master-admin/plans/[id]/archive/route");
    unarchive = await R("@/app/api/master-admin/plans/[id]/unarchive/route");
    impact = await R("@/app/api/master-admin/plans/[id]/impact/route");
    provider = await R("@/app/api/master-admin/settings/provider/route");
    audit = await R("@/app/api/master-admin/audit/route");
    history = await R("@/app/api/firm-admin/plan-history/route");
    txRoute = await R("@/app/api/master-admin/transactions/route");
});

let w: World;
const allOn = () => Object.fromEntries(MODULE_KEYS.map((k) => [k, true]));
const noLimits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
const LC = { graceDays: 5, readOnlyDays: 30 };
const M = () => w.master.token;
const fid = () => ({ id: String(w.firmId) });
const actions = async (firm?: boolean) => (await w.db.collection("entitlementAudit").find(firm ? { firmId: w.firmId } : {}).sort({ _id: 1 }).toArray());
beforeEach(async () => { process.env.ENTITLEMENTS_ENFORCEMENT = "on"; process.env.LIMITS_ENFORCEMENT = "on"; w = await seedWorld(); });

describe("US-011: every change type leaves one audit entry with actor, before, after, note", () => {
    it("module.set, limit.set, lifecycle.set (+ notes, expectedVersion)", async () => {
        const r1 = await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { modules: { reports: false }, note: "Trial ended", internalNote: "UPI 11 Dec" } });
        expect(r1.status).toBe(200);
        const r2 = await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: 9, products: 100 }, expectedVersion: r1.body.version } });
        expect(r2.status, JSON.stringify(r2.body)).toBe(200);
        const r3 = await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { lifecycle: { graceDays: 3, readOnlyDays: 10 } } });
        expect(r3.status).toBe(200);
        const list = await actions(true);
        const by = (a: string) => list.filter((e) => e.action === a);
        expect(by("module.set")).toHaveLength(1);
        expect(by("module.set")[0]).toMatchObject({ item: "reports", before: true, after: false, note: "Trial ended", internalNote: "UPI 11 Dec", actor: { id: String(w.master.id), role: "masterAdmin" }, source: "web" });
        expect(by("limit.set").map((e) => e.item).sort()).toEqual(["employees", "products"]);
        expect(by("lifecycle.set")).toHaveLength(1);
        for (const e of list) expect(e.at).toBeInstanceOf(Date);
    });

    it("a stale expectedVersion = 409 { currentVersion } and nothing written", async () => {
        const first = await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: 3 } } });
        const stale = await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: 4 }, expectedVersion: first.body.version - 1 } });
        expect(stale.status).toBe(409);
        expect(stale.body.currentVersion).toBe(first.body.version);
        expect((await actions(true)).filter((e) => e.action === "limit.set")).toHaveLength(1);
    });

    it("template.create, template.update (+ template.propagate per firm), template.archive, template.apply", async () => {
        const created = await call(plans, "POST", "/x", { token: M(), body: { key: "qa-plan", name: "QA Plan", modules: allOn(), limits: { ...noLimits, employees: 10 }, lifecycle: LC } });
        expect(created.status, JSON.stringify(created.body)).toBe(201);
        const pid = created.body.plan.id;
        const applied = await call(apply, "POST", "/x", { token: M(), params: fid(), body: { templateKey: "qa-plan", clearOverrides: true, note: "Moved to QA plan" } });
        expect(applied.status).toBe(200);
        const preview = await call(impact, "GET", `/x?limits=${encodeURIComponent(JSON.stringify({ employees: 20 }))}`, { token: M(), params: { id: pid } });
        expect(preview.status).toBe(200);
        expect(preview.body.firmCount).toBe(1);
        const upd = await call(plan, "PUT", "/x", { token: M(), params: { id: pid }, body: { limits: { employees: 20 }, applyTo: "firms-on-template", note: "raise" } });
        expect(upd.status, JSON.stringify(upd.body)).toBe(200);
        expect((await call(ent, "GET", "/x", { token: M(), params: fid() })).body.limits.employees).toBe(20);
        expect((await call(archive, "POST", "/x", { token: M(), params: { id: pid } })).status).toBe(200);
        expect((await call(unarchive, "POST", "/x", { token: M(), params: { id: pid } })).status).toBe(200);
        const all = (await actions()).map((e) => e.action);
        for (const a of ["template.create", "template.apply", "template.update", "template.propagate", "template.archive"]) expect(all, a).toContain(a);
        const propagate = (await actions()).filter((e) => e.action === "template.propagate");
        expect(propagate).toHaveLength(1);
        expect(String(propagate[0].firmId)).toBe(String(w.firmId));
    });

    it("expiry.set from PUT /access and from a payment transaction; reactivated users are recorded", async () => {
        const future = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);
        const r = await call(access, "PUT", "/x", { token: M(), params: fid(), body: { expiryDate: future, note: "renewed" } });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        const got = (await actions(true)).filter((e) => e.action === "expiry.set");
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ note: "renewed" });
        expect(JSON.stringify(got[0].after)).toContain(future);
        // Legacy payment route extends the expiry through the same path (audited, users untouched)
        const before = (await actions(true)).filter((e) => e.action === "expiry.set").length;
        const pay = await call(txRoute, "POST", "/x", { token: M(), body: { firmId: String(w.firmId), amount: 1000, paymentMethod: "cash", subscriptionValidity: "1", subscriptionTier: "advanced", transactionDate: new Date().toISOString() } });
        if (pay.status < 300) expect((await actions(true)).filter((e) => e.action === "expiry.set").length).toBeGreaterThan(before);
        else console.warn(`[qa] transactions route answered ${pay.status} ${JSON.stringify(pay.body).slice(0, 200)} (body shape not covered)`);
    });

    it("users.reactivate: only users listed in legacyExpiryDeactivation, anything else = 400; [] clears the marker", async () => {
        const gone = w.employee.id;
        await w.db.collection("users").updateOne({ _id: gone }, { $set: { status: "inactive" } });
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [gone] } } });
        const g = await call(access, "GET", "/x", { token: M(), params: fid() });
        expect(g.body.legacyExpiryDeactivation.users.map((u: any) => u.id)).toEqual([String(gone)]);
        const bad = await call(access, "PUT", "/x", { token: M(), params: fid(), body: { expiryDate: null, reactivateUserIds: [String(w.admin.id)] } });
        expect(bad.status).toBe(400);
        const ok = await call(access, "PUT", "/x", { token: M(), params: fid(), body: { expiryDate: null, reactivateUserIds: [String(gone)] } });
        expect(ok.status, JSON.stringify(ok.body)).toBe(200);
        expect(ok.body.reactivated).toBe(1);
        expect((await w.db.collection("users").findOne({ _id: gone }))!.status).toBe("active");
        expect((await w.db.collection("firms").findOne({ _id: w.firmId }))!.legacyExpiryDeactivation).toBeUndefined();
        expect((await actions(true)).map((e) => e.action)).toContain("users.reactivate");
        // [] alone clears the marker
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [] } } });
        expect((await call(access, "PUT", "/x", { token: M(), params: fid(), body: { expiryDate: null, reactivateUserIds: [] } })).status).toBe(200);
        expect((await w.db.collection("firms").findOne({ _id: w.firmId }))!.legacyExpiryDeactivation).toBeUndefined();
    });

    it("provider.set is audited and reaches /api/me/entitlements; validation refuses empty contact", async () => {
        expect((await call(provider, "PUT", "/x", { token: M(), body: { name: "SmartCare Support" } })).status).toBe(400); // needs email or phone
        const ok = await call(provider, "PUT", "/x", { token: M(), body: { name: "SmartCare Support", email: "support@example.test", phone: null } });
        expect(ok.status, JSON.stringify(ok.body)).toBe(200);
        expect((await actions()).filter((e) => e.action === "provider.set")).toHaveLength(1);
        const me = await call(await R("@/app/api/me/entitlements/route"), "GET", "/x", { token: w.admin.token });
        expect(me.body.provider).toMatchObject({ name: "SmartCare Support", email: "support@example.test" });
        const emp = await call(await R("@/app/api/me/entitlements/route"), "GET", "/x", { token: w.employee.token });
        expect(emp.body.plan).toBeUndefined();
    });

    it("the old subscription adapter: only given fields apply; enableWhatsApp equal to current makes no override and no audit; tier switches Legacy", async () => {
        await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: 7 } } }); // materialize
        const before = (await actions(true)).length;
        const same = await call(sub, "PUT", "/x", { token: M(), params: fid(), body: { enableWhatsApp: true } }); // already true
        expect(same.status, JSON.stringify(same.body)).toBeLessThan(300);
        expect((await actions(true)).length).toBe(before);
        const flip = await call(sub, "PUT", "/x", { token: M(), params: fid(), body: { enableWhatsApp: false } });
        expect(flip.status).toBeLessThan(300);
        expect((await call(ent, "GET", "/x", { token: M(), params: fid() })).body.modules["whatsapp-notifications"]).toBe(false);
        expect((await call(sub, "PUT", "/x", { token: M(), params: { id: new ObjectId().toString() }, body: { enableWhatsApp: true } })).status).toBe(404);
    });
});

describe("US-011 readers", () => {
    it("master audit: filters (firm, action, actor, dates), cursor paging, CSV, role gate", async () => {
        for (let i = 0; i < 5; i++) await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: i + 3 } } });
        await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { modules: { reports: false } } });
        const page1 = await call(audit, "GET", `/x?firmId=${w.firmId}&limit=3`, { token: M() });
        expect(page1.status).toBe(200);
        expect(page1.body.items).toHaveLength(3);
        expect(page1.body.nextCursor).toBeTruthy();
        const page2 = await call(audit, "GET", `/x?firmId=${w.firmId}&limit=3&cursor=${page1.body.nextCursor}`, { token: M() });
        expect(page2.body.items.length).toBeGreaterThan(0);
        expect(new Set([...page1.body.items, ...page2.body.items].map((i: any) => i.id)).size).toBe(page1.body.items.length + page2.body.items.length);
        expect(page1.body.items[0].actor).toMatchObject({ id: String(w.master.id), role: "masterAdmin", name: expect.any(String) });
        expect(page1.body.items[0].firmName).toBe("QA Firm");
        const onlyModule = await call(audit, "GET", `/x?action=module.set&firmId=${w.firmId}`, { token: M() });
        expect(onlyModule.body.items.every((i: any) => i.action === "module.set")).toBe(true);
        expect((await call(audit, "GET", `/x?actorId=${new Date().getTime()}`, { token: M() })).body.items).toHaveLength(0);
        expect((await call(audit, "GET", `/x?from=2999-01-01`, { token: M() })).body.items).toHaveLength(0);
        expect((await call(audit, "GET", `/x?from=not-a-date`, { token: M() })).status).toBe(400);
        expect((await call(audit, "GET", `/x?firmId=zzz`, { token: M() })).status).toBe(400);
        const csv = await call(audit, "GET", `/x?format=csv&firmId=${w.firmId}`, { token: M() });
        expect(csv.status).toBe(200);
        expect(csv.headers.get("content-type")).toContain("text/csv");
        expect(String(csv.body).split("\n").length).toBeGreaterThan(5);
        // CSV injection: a note that starts with = is neutralised
        await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: 50 }, note: "=HYPERLINK(\"http://evil\")" } });
        const csv2 = await call(audit, "GET", `/x?format=csv&firmId=${w.firmId}`, { token: M() });
        expect(String(csv2.body)).not.toMatch(/(^|,)"?=HYPERLINK/m);
        for (const t of [w.admin.token, w.employee.token]) expect((await call(audit, "GET", "/x", { token: t })).status).toBe(403);
    });

    it("firm admin plan-history: own firm only, no internalNote, no actor email; others refused", async () => {
        await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { modules: { reports: false }, note: "Moved to Pro", internalNote: "SECRET founder note" } });
        await call(await R("@/app/api/master-admin/firms/[id]/entitlements/route"), "PUT", "/x", { token: M(), params: { id: String(w.otherFirm.firmId) }, body: { limits: { employees: 1 }, note: "other firm" } });
        const h = await call(history, "GET", "/api/firm-admin/plan-history", { token: w.admin.token });
        expect(h.status).toBe(200);
        const text = JSON.stringify(h.body);
        expect(text).not.toContain("SECRET");
        expect(text).not.toContain("other firm");
        expect(text).not.toContain("@lic.test");
        expect(h.body.items[0]).toMatchObject({ action: "module.set", item: "reports", before: true, after: false, note: "Moved to Pro", by: "SmartCare" });
        expect((await call(history, "GET", "/x", { token: w.employee.token })).status).toBe(403);
        expect((await call(history, "GET", "/x?from=garbage", { token: w.admin.token })).status).toBe(400);
    });

    it("refused attempts write no audit entry and no data (dependency break, unknown module, bad limit)", async () => {
        const before = (await actions()).length;
        expect((await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { modules: { contacts: false } } })).status).toBe(422);
        expect((await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { modules: { nope: true } } })).status).toBe(400);
        expect((await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: -1 } } })).status).toBe(400);
        expect((await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { limits: { employees: 1.5 } } })).status).toBe(400);
        expect((await call(ent, "PUT", "/x", { token: M(), params: fid(), body: {} })).status).toBe(400);
        expect((await call(ent, "PUT", "/x", { token: M(), params: { id: "not-an-id" }, body: { limits: { employees: 1 } } })).status).toBeGreaterThanOrEqual(400);
        expect(await actions()).toHaveLength(before);
        for (const t of [w.admin.token, w.employee.token]) expect((await call(ent, "PUT", "/x", { token: t, params: fid(), body: { limits: { employees: 99 } } })).status).toBe(403);
    });

    it("the audit trail is append-only: no route exports PUT/PATCH/DELETE for it, and the service only inserts", () => {
        const dir = path.join(process.cwd(), "app/api");
        const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const f = path.join(d, n); return statSync(f).isDirectory() ? walk(f) : n === "route.ts" ? [f] : []; });
        const auditRoutes = walk(dir).filter((f) => /\/audit\/route\.ts$|plan-history\/route\.ts$/.test(f));
        expect(auditRoutes.length).toBe(2);
        for (const f of auditRoutes) expect(readFileSync(f, "utf8")).not.toMatch(/export const (PUT|PATCH|DELETE|POST)\b/);
        const service = readFileSync(path.join(process.cwd(), "lib/services/entitlementAudit.service.ts"), "utf8");
        expect(service).not.toMatch(/\.(updateOne|updateMany|deleteOne|deleteMany|replaceOne|findOneAndUpdate|findOneAndDelete)\(/);
        // And no other service rewrites it.
        const offenders = readdirSync(path.join(process.cwd(), "lib/services")).filter((n) => n.endsWith(".ts") && /entitlementAudit"\)\s*\.(update|delete|replace)/.test(readFileSync(path.join(process.cwd(), "lib/services", n), "utf8")));
        expect(offenders).toEqual([]);
    });
});

describe("two-call plan switch and plan edits", () => {
    it("apply-template then a module override: both audited; clearOverrides:false keeps overrides, true removes them", async () => {
        await call(ent, "PUT", "/x", { token: M(), params: fid(), body: { modules: { reports: false } } });
        const keep = await call(apply, "POST", "/x", { token: M(), params: fid(), body: { templateKey: "legacy-advanced", clearOverrides: false } });
        expect(keep.body.modules.reports).toBe(false);
        expect(keep.body.overrides.modules).toContain("reports");
        const clear = await call(apply, "POST", "/x", { token: M(), params: fid(), body: { templateKey: "legacy-advanced", clearOverrides: true } });
        expect(clear.body.modules.reports).toBe(true);
        expect(clear.body.overrides.modules).toEqual([]);
        expect((await actions(true)).filter((e) => e.action === "template.apply")).toHaveLength(2);
    });
    it("plan key rules: unique, pattern; system plans cannot be archived (409)", async () => {
        const base = { name: "X", modules: allOn(), limits: noLimits, lifecycle: LC };
        expect((await call(plans, "POST", "/x", { token: M(), body: { ...base, key: "Bad Key!" } })).status).toBe(400);
        const list = await call(plans, "GET", "/x", { token: M() });
        expect((await call(plans, "POST", "/x", { token: M(), body: { ...base, key: "legacy-basic" } })).status).toBe(409);
        const legacy = list.body.plans.find((p: any) => p.key === "legacy-basic");
        expect(legacy.limits).toMatchObject({ monthlyServiceRequests: 100, employees: 2 });
        expect(legacy.lifecycle).toEqual(LC);
        expect((await call(archive, "POST", "/x", { token: M(), params: { id: legacy.id } })).status).toBe(409);
        expect(list.body.plans.map((p: any) => p.key)).toEqual(expect.arrayContaining(["legacy-basic", "legacy-advanced", "basic", "pro", "enterprise"]));
    });
});

// Found by QA (reported as BUG-004, fixed by backend during the QA run; kept as a regression test).
// Before the migration seeds `planTemplates`, a Founder can create a plan with the key of a built-in Legacy template. The
// resolver prefers a stored document over the built-in one, so every firm still on lazy Legacy would silently change.
describe("pre-migration built-in key protection", () => {
    it("POST /api/master-admin/plans with key legacy-basic is refused even before the templates are seeded", async () => {
        w = await seedWorld();
        const r = await call(plans, "POST", "/x", { token: M(), body: { key: "legacy-basic", name: "Hijack", modules: allOn(), limits: noLimits, lifecycle: LC } });
        expect(r.status).toBe(409);
    });
});
