// T-118: grandfathering (D18), the placeholder lists, report v2 and the new endpoints (WARRANTY_ARCHITECTURE 16.11 items 1-12).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Actor, anchorDoc, createRma, day, getDb, rejects, replaceSameDay, resetAll, seedContact, seedFirm, setMode, view, type World } from "./helpers";

let w: World;
let out: string;
const TSX = path.resolve("node_modules/.bin/tsx");
const SCRIPT = path.resolve("scripts/backfill-serial-anchors.ts");
const run = (args: string[], env: Record<string, string> = {}) => spawnSync(TSX, [SCRIPT, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
const dbName = () => process.env.MONGODB_DB!;
const report = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));
const at = (d: string) => new Date(`${d}T10:00:00Z`);
const svc = () => import("@/lib/services/serialAnchor.service");

beforeAll(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "anchor-gf-"));
});
beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Legacy Firm", "inherit");
});

async function rma(opts: { code: string; contact: string; created: string; status?: string; items: { serial: string; date: string | null; status?: string }[]; updates?: any[]; productId?: string }) {
    const _id = new ObjectId();
    await w.db.collection("serviceRequests").insertOne({
        _id, firmId: w.firmOid, contactId: new ObjectId(opts.contact), rmaCode: opts.code, status: opts.status ?? "in_for_service", createdAt: at(opts.created), updatedAt: at(opts.created),
        servicedProducts: [{ productId: new ObjectId(opts.productId ?? w.productId), productName: "Split AC", companyId: new ObjectId(w.companyId), companyName: "Acme", quantity: opts.items.length, items: opts.items.map((i) => ({ serialNumber: i.serial, problemDescription: "x", purchaseDate: i.date ? at(i.date) : null, inWarranty: true, serviceCharge: 0, status: i.status ?? "in_for_service" })) }],
        statusUpdates: opts.updates ?? [],
    });
    return _id;
}
const repl = (oldSerial: string, newSerial: string, when: string) => ({ _id: new ObjectId(), status: "same_day_replacement", updatedAt: at(when), details: { item: oldSerial, replacements: [{ oldSerial, newSerial }] } });
async function ticket(code: string, serial: string, date: string, created: string, months: number | null, status = "closed") {
    await w.db.collection("onSiteRequests").insertOne({ _id: new ObjectId(), firmId: w.firmOid, ticketId: code, status, createdAt: at(created), customerDetails: { name: "Someone", phone: "9876543210" }, productDetails: { name: "Split AC", serialNumber: serial }, billingDetails: { billingDate: at(date), ...(months !== null ? { warrantyMonths: months } : {}) } });
}
const anchors = () => w.db.collection("serialPurchaseAnchors").find({}).toArray() as Promise<any[]>;
const anchor = async (key: string) => (await anchors()).find((a) => a.serialKey === key);

describe("placeholder lists (16.3)", () => {
    it("the built-in list: extended words and the dummy-number patterns", async () => {
        const { isPlaceholderSerial } = await import("@/lib/utils/serial-key");
        for (const v of ["CHANGE SN", "change stock", "Sem Stock", "card change", "hold", "2222", "33333", "99999", "12345", "123456789", "01234", "000000000001", "0000", "000012", "na", "N/A", "--"]) {
            expect(isPlaceholderSerial(v), v).toBe(true);
        }
        for (const v of ["1234", "12346", "AB12345", "2223", "100000000001", "000123", "ABCDE", "12345X", "654321"]) {
            expect(isPlaceholderSerial(v), v).toBe(false);
        }
    });

    it("a firm entry matches after trim, case and space collapse", async () => {
        const { isPlaceholderSerial } = await import("@/lib/utils/serial-key");
        expect(isPlaceholderSerial("  ravi  stores ", ["RAVI STORES"])).toBe(true);
        expect(isPlaceholderSerial("ravi stores 2", ["RAVI STORES"])).toBe(false);
    });

    it("mode on: a dummy number needs no date and gets no anchor", async () => {
        await setMode(w, "on");
        const rma1 = await createRma(w, [{ serial: "22222", date: null }, { serial: "HOLD", date: null }]);
        expect(rma1.items).toHaveLength(2);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
    });

    it("a serial added to the firm list becomes inert at once, and comes back when removed", async () => {
        await setMode(w, "on");
        const s = await svc();
        await createRma(w, [{ serial: "ABC-1001", date: "2026-02-05" }]);
        expect(await view(w, "ABC-1001")).toMatchObject({ state: "anchored", locked: true });
        const put = await s.setPlaceholderList({ firmId: w.firmId, values: ["abc-1001 "], actorId: w.admin.id });
        expect(put).toEqual({ values: ["ABC-1001"], inertAnchors: 1 });
        expect(await view(w, "ABC-1001")).toMatchObject({ state: "placeholder", locked: false, purchaseDate: null });
        const again = await createRma(w, [{ serial: "ABC-1001", date: "2026-09-09" }]);
        expect(day(again.items[0].purchaseDate)).toBe("2026-09-09"); // today's behaviour: its own date
        expect((await s.resolveEffectiveDate(w.firmId, "ABC-1001")).anchor).toBeNull();
        expect(await s.getAnchor(w.firmId, "abc-1001")).toBeNull();
        expect((await rejects(s.correct({ firmId: w.firmId, serial: "ABC-1001", purchaseDate: "2026-01-01", reason: "a perfectly good reason", actor: { id: w.admin.id } }))).extra.code).toBe("PLACEHOLDER_SERIAL");
        await s.setPlaceholderList({ firmId: w.firmId, values: [], actorId: w.admin.id });
        expect(await view(w, "ABC-1001")).toMatchObject({ state: "anchored", purchaseDate: "2026-02-05", locked: true });
    });

    it("linking and selling ignore a listed serial; the list is cached for 60 s and cleared by the PUT", async () => {
        await setMode(w, "on");
        const s = await svc();
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { anchorPlaceholderSerials: ["B2002"] } });
        s.clearPlaceholderCache();
        const link = await s.linkReplacement({ firmId: w.firmId, oldSerial: "A1001", newSerial: "b2002", ref: { kind: "manual", ref: "m:1", id: "1", code: "M" }, eventAt: new Date() });
        expect(link).toEqual({ linked: false, reason: "placeholder" });
        const sale = await s.markNewSale({ firmId: w.firmId, serial: "B2002", billDate: new Date("2026-05-05"), ref: { kind: "manual", ref: "bill:1", id: "1", code: "B" } });
        expect(sale).toEqual({ applied: false, reason: "placeholder" });
        // edit the firm document behind the cache: the old answer stands until the cache is cleared
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { anchorPlaceholderSerials: [] } });
        expect((await s.linkReplacement({ firmId: w.firmId, oldSerial: "A1001", newSerial: "b2002", ref: { kind: "manual", ref: "m:2", id: "1", code: "M" }, eventAt: new Date() })).reason).toBe("placeholder");
        s.clearPlaceholderCache();
        expect((await s.linkReplacement({ firmId: w.firmId, oldSerial: "A1001", newSerial: "b2002", ref: { kind: "manual", ref: "m:3", id: "1", code: "M" }, eventAt: new Date() })).linked).toBe(true);
    });

    it("validates and normalises the list, and audits each change (last 200 kept)", async () => {
        const s = await svc();
        const bad = async (values: unknown) => (await rejects(s.setPlaceholderList({ firmId: w.firmId, values, actorId: w.admin.id }))).extra.code;
        expect(await bad("x")).toBe("PLACEHOLDER_LIST_INVALID");
        expect(await bad([1])).toBe("PLACEHOLDER_LIST_INVALID");
        expect(await bad([""])).toBe("PLACEHOLDER_LIST_INVALID");
        expect(await bad(["   "])).toBe("PLACEHOLDER_LIST_INVALID");
        expect(await bad(["x".repeat(65)])).toBe("PLACEHOLDER_LIST_INVALID");
        expect(await bad(Array.from({ length: 501 }, (_, i) => `V${i}`))).toBe("PLACEHOLDER_LIST_INVALID");
        const ok = await s.setPlaceholderList({ firmId: w.firmId, values: Array.from({ length: 500 }, (_, i) => `v${i}`), actorId: w.admin.id });
        expect(ok.values).toHaveLength(500);
        const r = await s.setPlaceholderList({ firmId: w.firmId, values: ["k  one", "K ONE", "two"], actorId: w.admin.id });
        expect(r.values).toEqual(["K ONE", "TWO"]);
        const firm: any = await w.db.collection("firms").findOne({ _id: w.firmOid });
        const last = firm.anchorPlaceholderAudit[firm.anchorPlaceholderAudit.length - 1];
        expect(last).toMatchObject({ added: ["K ONE", "TWO"] });
        expect(last.removed).toHaveLength(500);
        expect(String(last.byUserId)).toBe(w.admin.id);
        for (let i = 0; i < 205; i++) await s.setPlaceholderList({ firmId: w.firmId, values: [`n${i}`], actorId: w.admin.id });
        expect((await w.db.collection("firms").findOne({ _id: w.firmOid }) as any).anchorPlaceholderAudit).toHaveLength(200);
    });
});

async function token(user: { id: string; role: string; firmId: string | null }) {
    return new SignJWT({ id: user.id, role: user.role, firmId: user.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
}
async function call(handler: any, url: string, user: { id: string; role: string; firmId: string | null } | null, body?: unknown, method = body === undefined ? "GET" : "POST") {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (user) headers.authorization = `Bearer ${await token(user)}`;
    const res = await handler(new NextRequest(`http://localhost${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve({}) });
    return { status: res.status as number, json: await res.json() };
}
async function masterAdmin() {
    const _id = new ObjectId();
    await w.db.collection("users").insertOne({ _id, role: "masterAdmin", name: "master", phone: "9000000099", email: "m@x.test", status: "active", firmId: null });
    return { id: _id.toString(), role: "masterAdmin", firmId: null };
}

describe("GET and PUT /api/firm-admin/serial-anchors/placeholders", () => {
    const url = "/api/firm-admin/serial-anchors/placeholders";

    it("a firm admin reads and replaces their own list; the answer has values, builtIn and inertAnchors", async () => {
        await setMode(w, "on");
        const { GET, PUT } = await import("@/app/api/firm-admin/serial-anchors/placeholders/route");
        await createRma(w, [{ serial: "SHOP-ONE", date: "2026-02-05" }]);
        const empty = await call(GET, url, w.admin);
        expect(empty.status).toBe(200);
        expect(empty.json.values).toEqual([]);
        expect(empty.json.builtIn).toEqual(expect.arrayContaining(["NA", "CHANGE SN", "HOLD"]));
        const put = await call(PUT, url, w.admin, { values: ["shop-one", "Ravi Stores"] }, "PUT");
        expect(put.status).toBe(200);
        expect(put.json).toEqual({ values: ["SHOP-ONE", "RAVI STORES"], inertAnchors: 1 });
        expect((await call(GET, url, w.admin)).json.values).toEqual(["SHOP-ONE", "RAVI STORES"]);
        expect((await call(PUT, url, w.admin, { values: "no" }, "PUT")).status).toBe(400);
        expect((await call(PUT, url, w.admin, { values: ["x".repeat(65)] }, "PUT")).json.code).toBe("PLACEHOLDER_LIST_INVALID");
    });

    it("refuses employees and anonymous callers; a firm admin cannot reach another firm even with ?firmId=", async () => {
        const { GET, PUT } = await import("@/app/api/firm-admin/serial-anchors/placeholders/route");
        const other = await seedFirm("Firm B");
        expect((await call(GET, url, w.emp)).status).toBe(403);
        expect((await call(PUT, url, w.emp, { values: [] }, "PUT")).status).toBe(403);
        expect((await call(GET, url, null)).status).toBe(401);
        await call(PUT, url, other.admin, { values: ["B-ONLY"] }, "PUT");
        const mine = await call(GET, `${url}?firmId=${other.firmId}`, w.admin);
        expect(mine.json.values).toEqual([]); // the query is ignored for a firm admin
    });

    it("the master admin works on any firm, and must name one", async () => {
        const { GET, PUT } = await import("@/app/api/firm-admin/serial-anchors/placeholders/route");
        const m = await masterAdmin();
        expect((await call(GET, url, m)).json.code).toBe("FIRM_REQUIRED");
        expect((await call(GET, `${url}?firmId=nope`, m)).status).toBe(400);
        expect((await call(GET, `${url}?firmId=${new ObjectId()}`, m)).status).toBe(404);
        const put = await call(PUT, `${url}?firmId=${w.firmId}`, m, { values: ["Seeded"] }, "PUT");
        expect(put.json.values).toEqual(["SEEDED"]);
        const firm: any = await w.db.collection("firms").findOne({ _id: w.firmOid });
        expect(String(firm.anchorPlaceholderAudit[0].byUserId)).toBe(m.id);
    });
});

describe("grandfathering in the backfill (16.8.2)", () => {
    async function threshold() {
        const x = await seedContact(w, "Customer X");
        // GF-2M30: the later job gives 2 months 30 days more cover: not grandfathered
        await rma({ code: "R-1", contact: x, created: "2025-01-12", status: "closed", items: [{ serial: "GF-2M30", date: "2025-01-10", status: "closed" }] });
        await rma({ code: "R-2", contact: x, created: "2025-06-01", status: "closed", items: [{ serial: "GF-2M30", date: "2025-04-09", status: "closed" }] });
        // GF-3M0: exactly 3 months more cover: grandfathered
        await rma({ code: "R-3", contact: x, created: "2025-01-12", status: "closed", items: [{ serial: "GF-3M0", date: "2025-01-10", status: "closed" }] });
        await rma({ code: "R-4", contact: x, created: "2025-06-01", status: "closed", items: [{ serial: "GF-3M0", date: "2025-04-10", status: "closed" }] });
        // same date later: no loss at all
        await rma({ code: "R-5", contact: x, created: "2025-01-12", status: "closed", items: [{ serial: "GF-NONE", date: "2025-01-10", status: "closed" }] });
        await rma({ code: "R-6", contact: x, created: "2025-06-01", status: "closed", items: [{ serial: "GF-NONE", date: "2025-01-10", status: "closed" }] });
    }

    it("the threshold edges: 2 months 30 days stays, exactly 3 months is grandfathered; the kept date is the most-cover date", async () => {
        await threshold();
        const dir = path.join(out, "edges");
        const r = run([`--confirm=${dbName()}`, "--apply", `--out=${dir}`, "--run-id=edge1"]);
        expect(r.status, r.stderr).toBe(0);
        expect(day((await anchor("GF-2M30")).purchaseDate)).toBe("2025-01-10");
        expect((await anchor("GF-2M30")).grandfathered).toBeNull();
        const gf = await anchor("GF-3M0");
        expect(day(gf.purchaseDate)).toBe("2025-04-10");
        expect(gf.source).toBe("backfill");
        expect(day(gf.effectivePurchaseDate)).toBe("2025-04-10");
        expect(gf.grandfathered).toMatchObject({ monthsLost: 3, daysLost: 90, runId: "edge1", warrantyMonths: 12, firstRegistrationJob: { code: "R-3" }, keptFromJob: { code: "R-4" } });
        expect(day(gf.grandfathered.firstRegistrationDate)).toBe("2025-01-10");
        expect(day(gf.grandfathered.firstCoveredThrough)).toBe("2026-01-10");
        expect(day(gf.grandfathered.keptCoveredThrough)).toBe("2026-04-10");
        expect(gf.history.map((h: any) => h.action)).toEqual(["backfilled", "grandfathered"]);
        expect(gf.version).toBe(2);
        expect((await anchor("GF-NONE")).grandfathered).toBeNull();
        const c = report(dir).summary.categories;
        expect(c.grandfathered).toBe(1);
        expect(c.shrinks_under_3_months).toBe(1);
        const rows: any[] = report(dir).rows;
        expect(rows.find((x) => x.serial === "GF-3M0")).toMatchObject({ grandfathered: "yes", monthsLost: 3, firstRegistrationDate: "2025-01-10", keptDate: "2025-04-10", firstJobCode: "R-3", keptJobCode: "R-4", newEnd: "2026-04-10", oldEndMax: "2026-04-10", endShiftDays: 0, direction: "same" });
        expect(rows.find((x) => x.serial === "GF-2M30")).toMatchObject({ grandfathered: "no", newEnd: "2026-01-10", oldEndMax: "2026-04-09", endShiftDays: -89, direction: "shrinks" });
    });

    it("a rerun changes nothing (the flag is kept, not applied twice)", async () => {
        await threshold();
        expect(run([`--confirm=${dbName()}`, "--apply", `--out=${path.join(out, "r1")}`, "--run-id=rr1"]).status).toBe(0);
        const first = JSON.stringify((await anchors()).sort((a, b) => a.serialKey.localeCompare(b.serialKey)));
        const second = run([`--confirm=${dbName()}`, "--apply", `--out=${path.join(out, "r2")}`, "--run-id=rr2"]);
        expect(second.status, second.stderr).toBe(0);
        expect(JSON.stringify((await anchors()).sort((a, b) => a.serialKey.localeCompare(b.serialKey)))).toBe(first);
        expect(report(path.join(out, "r2")).summary.categories.grandfathered).toBe(1);
    });

    it("different warranty months per job: the longer warranty wins even on an earlier date", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2025-06-02", status: "closed", items: [{ serial: "DM-1001", date: "2025-06-01", status: "closed" }] });
        await ticket("OS-2025-0001", "DM-1001", "2025-03-01", "2025-09-01", 36);
        const dir = path.join(out, "months");
        expect(run([`--confirm=${dbName()}`, "--apply", `--out=${dir}`, "--run-id=mo1"]).status).toBe(0);
        const a = await anchor("DM-1001");
        expect(day(a.purchaseDate)).toBe("2025-03-01");
        expect(a.grandfathered).toMatchObject({ warrantyMonths: 36, keptFromJob: { code: "OS-2025-0001", kind: "on_site" } });
        expect(day(a.grandfathered.keptCoveredThrough)).toBe("2028-03-01");
        expect(a.grandfathered.monthsLost).toBe(21); // 1 Jun 2026 (first job) to 1 Mar 2028
    });

    it("a grandfathered root carries its chain; a replacement is never grandfathered on its own", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2024-01-12", status: "closed", items: [{ serial: "GC-A001", date: "2024-01-10", status: "same_day_replacement" }], updates: [repl("GC-A001", "GC-B002", "2024-02-01")] });
        await rma({ code: "R-2", contact: x, created: "2025-01-12", status: "closed", items: [{ serial: "GC-A001", date: "2024-11-20", status: "closed" }] });
        // the replacement has two jobs of its own with very different dates: it still follows its root
        await rma({ code: "R-3", contact: x, created: "2024-03-01", status: "closed", items: [{ serial: "GC-B002", date: "2023-01-01", status: "closed" }] });
        await rma({ code: "R-4", contact: x, created: "2025-03-01", status: "closed", items: [{ serial: "GC-B002", date: "2025-02-01", status: "closed" }] });
        const dir = path.join(out, "chain");
        expect(run([`--confirm=${dbName()}`, "--apply", `--out=${dir}`, "--run-id=ch1"]).status).toBe(0);
        const root = await anchor("GC-A001");
        const repl1 = await anchor("GC-B002");
        expect(day(root.purchaseDate)).toBe("2024-11-20");
        expect(root.grandfathered).toMatchObject({ monthsLost: 10 });
        expect(repl1.kind).toBe("replacement");
        expect(repl1.grandfathered ?? null).toBeNull();
        expect(day(repl1.effectivePurchaseDate)).toBe("2024-11-20");
        await setMode(w, "on");
        expect(await view(w, "GC-B002")).toMatchObject({ purchaseDate: "2024-11-20", kind: "replacement" });
        const rows: any[] = report(dir).rows;
        expect(rows.find((x) => x.serial === "GC-B002").grandfathered).toBe("no");
    });

    it("direct-sale and staff-corrected roots are not grandfathered; they are listed as grandfather_skipped", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2024-01-12", status: "closed", items: [{ serial: "DS-1001", date: "2024-01-10", status: "closed" }] });
        await rma({ code: "R-2", contact: x, created: "2025-06-02", status: "closed", items: [{ serial: "DS-1001", date: "2025-06-01", status: "closed" }] });
        await w.db.collection("directStockBills").insertOne({ _id: new ObjectId(), firmId: w.firmOid, billNumber: "DSB-1", serialNumber: "DS-1001", productName: "Split AC", createdAt: at("2025-12-02"), customer: { name: "Buyer", phone: "9811111111" }, billing: { billDate: at("2025-12-01") } });
        const dir = path.join(out, "skip");
        expect(run([`--confirm=${dbName()}`, `--out=${dir}`, "--run-id=sk1"]).status).toBe(0);
        const rep = report(dir);
        expect(rep.summary.categories.grandfathered ?? 0).toBe(0);
        expect(rep.summary.categories.grandfather_skipped).toBe(1);
        expect(rep.exceptions.grandfather_skipped[0]).toMatchObject({ serial: "DS-1001", jobCodes: ["R-1", "R-2"] });
        expect(rep.exceptions.grandfather_skipped[0].detail).toContain("direct_sale");
        expect(await anchors()).toHaveLength(0); // dry run
    });

    it("a date after the day the job was created is invalid (judged at the job, not today) and is reported with the job code", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2025-03-01", status: "closed", items: [{ serial: "FU-1001", date: "2025-06-01", status: "closed" }] });
        await rma({ code: "R-2", contact: x, created: "2025-07-01", status: "closed", items: [{ serial: "FU-1001", date: "2025-02-01", status: "closed" }] });
        await rma({ code: "R-3", contact: x, created: "2025-07-01", status: "closed", items: [{ serial: "FU-2002", date: "1925-02-01", status: "closed" }] });
        const dir = path.join(out, "invalid");
        expect(run([`--confirm=${dbName()}`, `--out=${dir}`, "--run-id=iv1"]).status).toBe(0);
        const rep = report(dir);
        expect(rep.summary.categories.invalid_date).toBe(2);
        const list = rep.exceptions.invalid_date;
        expect(list.find((e: any) => e.serial === "FU-1001")).toMatchObject({ jobCodes: ["R-1"] });
        expect(list.find((e: any) => e.serial === "FU-1001").detail).toContain("after the day the job was created");
        expect(list.find((e: any) => e.serial === "FU-2002").detail).toContain("before 2000");
        const row = rep.rows.find((r: any) => r.serial === "FU-1001");
        expect(row.rootDate).toBe("2025-02-01"); // the first job with a valid date dates the root
        expect(row.jobList).toBe("R-1@2025-06-01 R-2@2025-02-01");
    });
});

describe("service functions: lifecycle of the flag (16.11 items 2, 4, 5, 6)", () => {
    async function flagged() {
        await setMode(w, "on");
        const s = await svc();
        const rma1 = await createRma(w, [{ serial: "GF-1001", date: "2025-01-10" }]);
        const second = await s.applyGrandfathering(w.firmId, "GF-1001", {
            firstRegistrationDate: new Date("2025-01-10"), firstRegistrationJob: { kind: "rma", id: rma1.id, code: rma1.rmaCode, at: new Date("2025-01-12") },
            keptDate: new Date("2025-06-01"), keptFromJob: { kind: "rma", id: "x", code: "R-9", at: new Date("2025-06-02") }, warrantyMonths: 12,
            firstCoveredThrough: new Date("2026-01-10"), keptCoveredThrough: new Date("2026-06-01"), monthsLost: 4, daysLost: 142, runId: "t1",
        });
        expect(second.applied).toBe(true);
        return { s, rma1 };
    }

    it("the view locks to the kept date with its own reason, block and label", async () => {
        const { rma1 } = await flagged();
        const v = await view(w, "GF-1001", { job: { kind: "rma", id: rma1.id } });
        expect(v).toMatchObject({ purchaseDate: "2025-06-01", locked: true, lockedReason: "grandfathered", canEditOnThisJob: false, canCorrect: true });
        expect(v.grandfathered).toEqual({ firstRegistrationDate: "2025-01-10", keptDate: "2025-06-01", monthsLost: 4, firstJobCode: rma1.rmaCode, keptJobCode: "R-9", reviewed: false });
        expect(v.label).toBe("Cover kept from before the switch (job R-9); first registered 10 Jan 2025");
        const next = await createRma(w, [{ serial: "GF-1001", date: "2025-01-10" }]);
        expect(day(next.items[0].purchaseDate)).toBe("2025-06-01");
    });

    it("the same-job typo fix is not offered on a grandfathered root", async () => {
        const { s, rma1 } = await flagged();
        const fix = await s.fixDateAtSource({ firmId: w.firmId, serial: "GF-1001", newDate: new Date("2025-02-02"), job: { kind: "rma", id: rma1.id, code: rma1.rmaCode } });
        expect(fix.fixed).toBe(false);
    });

    it("review: 'keep longer cover' changes no date, bumps the version, and is recorded", async () => {
        const { s } = await flagged();
        const done = await s.reviewGrandfathered({ firmId: w.firmId, serial: "gf-1001", note: "  customer kept the bill  ", expectedVersion: 2, actor: { id: w.admin.id, name: "admin" } });
        expect(done.version).toBe(3);
        const doc = await anchorDoc(w, "GF-1001");
        expect(day(doc.purchaseDate)).toBe("2025-06-01");
        expect(doc.grandfathered).toMatchObject({ reviewNote: "customer kept the bill" });
        expect(String(doc.grandfathered.reviewedBy)).toBe(w.admin.id);
        expect(doc.history[doc.history.length - 1]).toMatchObject({ action: "grandfather_reviewed", note: "customer kept the bill" });
        expect((await view(w, "GF-1001")).grandfathered?.reviewed).toBe(true);
    });

    it("review errors: not grandfathered, unknown, stale version, mode off", async () => {
        const { s } = await flagged();
        await createRma(w, [{ serial: "PLAIN-1", date: "2026-01-01" }]);
        const actor = { id: w.admin.id, name: "a" };
        expect((await rejects(s.reviewGrandfathered({ firmId: w.firmId, serial: "PLAIN-1", actor }))).extra.code).toBe("NOT_GRANDFATHERED");
        expect((await rejects(s.reviewGrandfathered({ firmId: w.firmId, serial: "NOPE-1", actor }))).extra.code).toBe("ANCHOR_NOT_FOUND");
        const stale = await rejects(s.reviewGrandfathered({ firmId: w.firmId, serial: "GF-1001", expectedVersion: 1, actor }));
        expect(stale.status).toBe(409);
        expect(stale.extra).toMatchObject({ code: "VERSION_CONFLICT", version: 2 });
        await setMode(w, "off");
        expect((await rejects(s.reviewGrandfathered({ firmId: w.firmId, serial: "GF-1001", actor }))).extra.code).toBe("ANCHOR_MODE_OFF");
        await setMode(w, "shadow");
        await s.reviewGrandfathered({ firmId: w.firmId, serial: "GF-1001", actor }); // allowed: it changes no date
    });

    it("a correction clears the flag (the old state stays in history); the chain follows", async () => {
        const { s } = await flagged();
        await s.linkReplacement({ firmId: w.firmId, oldSerial: "GF-1001", newSerial: "GF-2002", ref: { kind: "manual", ref: "m:1", id: "1", code: "M" }, eventAt: new Date() });
        await s.correct({ firmId: w.firmId, serial: "GF-1001", purchaseDate: "2025-01-10", reason: "use the first registration date", actor: { id: w.admin.id, name: "a" } });
        const doc = await anchorDoc(w, "GF-1001");
        expect(doc.grandfathered).toBeNull();
        expect(day(doc.purchaseDate)).toBe("2025-01-10");
        expect(doc.history[doc.history.length - 1].before.grandfathered).toMatchObject({ monthsLost: 4 });
        expect((await view(w, "GF-2002")).purchaseDate).toBe("2025-01-10");
        expect((await view(w, "GF-1001")).grandfathered).toBeUndefined();
    });

    it("a new sale clears it; unlinking the sale restores it", async () => {
        const { s } = await flagged();
        const ref = { kind: "manual" as const, ref: "bill:7", id: "7", code: "B-7" };
        await s.markNewSale({ firmId: w.firmId, serial: "GF-1001", billDate: new Date("2026-04-04"), ref, eventAt: new Date(Date.now() + 60_000) });
        expect((await anchorDoc(w, "GF-1001")).grandfathered).toBeNull();
        expect((await s.unlink({ firmId: w.firmId, serial: "GF-1001", ref: "bill:7" })).unlinked).toBe(true);
        const back = await anchorDoc(w, "GF-1001");
        expect(back.grandfathered).toMatchObject({ monthsLost: 4 });
        expect(day(back.purchaseDate)).toBe("2025-06-01");
    });

    it("re-issuing the root as a replacement clears it; unlinking the re-issue restores it", async () => {
        const { s } = await flagged();
        await createRma(w, [{ serial: "OTHER-1", date: "2026-01-01" }]);
        const ref = { kind: "manual" as const, ref: "m:re", id: "re", code: "M-RE" };
        const res = await s.linkReplacement({ firmId: w.firmId, oldSerial: "OTHER-1", newSerial: "GF-1001", ref, eventAt: new Date(Date.now() + 60_000) });
        expect(res).toMatchObject({ linked: true, reissued: true });
        expect((await anchorDoc(w, "GF-1001"))).toMatchObject({ kind: "replacement", grandfathered: null });
        expect((await s.unlink({ firmId: w.firmId, serial: "GF-1001", ref: "m:re" })).unlinked).toBe(true);
        const back = await anchorDoc(w, "GF-1001");
        expect(back).toMatchObject({ kind: "root" });
        expect(back.grandfathered).toMatchObject({ monthsLost: 4 });
    });

    it("applyGrandfathering leaves replacements, direct sales and corrected roots alone", async () => {
        await setMode(w, "on");
        const s = await svc();
        const rma1 = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma1.id, "A1001", "B2002");
        const data = { firstRegistrationDate: new Date("2025-01-10"), firstRegistrationJob: { kind: "rma" as const, id: "1", code: "R-1", at: new Date() }, keptDate: new Date("2025-06-01"), keptFromJob: { kind: "rma" as const, id: "2", code: "R-2", at: new Date() }, warrantyMonths: 12, firstCoveredThrough: new Date("2026-01-10"), keptCoveredThrough: new Date("2026-06-01"), monthsLost: 4, daysLost: 142, runId: "t" };
        expect((await s.applyGrandfathering(w.firmId, "B2002", data)).reason).toBe("not_root");
        await s.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-02-01", reason: "a perfectly good reason", actor: { id: w.admin.id, name: "a" } });
        expect((await s.applyGrandfathering(w.firmId, "A1001", data)).reason).toBe("source");
        expect((await s.applyGrandfathering(w.firmId, "NOPE-1", data)).reason).toBe("not_found");
    });
});

describe("POST /api/firm-admin/serial-anchors/grandfathered/review and the exceptions list", () => {
    const url = "/api/firm-admin/serial-anchors/grandfathered/review";
    async function flagTwo() {
        await setMode(w, "on");
        const s = await svc();
        for (const [serial, kept] of [["GF-1001", "2025-06-01"], ["GF-2002", "2025-07-01"]] as const) {
            const r = await createRma(w, [{ serial, date: "2025-01-10" }]);
            await s.applyGrandfathering(w.firmId, serial, {
                firstRegistrationDate: new Date("2025-01-10"), firstRegistrationJob: { kind: "rma", id: r.id, code: r.rmaCode, at: new Date("2025-01-12") },
                keptDate: new Date(kept), keptFromJob: { kind: "rma", id: "x", code: `K-${serial}`, at: new Date() }, warrantyMonths: 12,
                firstCoveredThrough: new Date("2026-01-10"), keptCoveredThrough: new Date("2026-06-01"), monthsLost: 4, daysLost: 142, runId: "t1",
            });
        }
    }

    it("takes {serial, expectedVersion, note?} and answers errors as {error, code}", async () => {
        const { POST } = await import("@/app/api/firm-admin/serial-anchors/grandfathered/review/route");
        await flagTwo();
        expect((await call(POST, url, w.emp, { serial: "GF-1001" })).status).toBe(403);
        expect((await call(POST, url, null, { serial: "GF-1001" })).status).toBe(401);
        expect((await call(POST, url, w.admin, {})).status).toBe(400);
        expect((await call(POST, url, w.admin, { serial: "GF-1001", expectedVersion: "x" })).status).toBe(400);
        const stale = await call(POST, url, w.admin, { serial: "GF-1001", expectedVersion: 99 });
        expect(stale.status).toBe(409);
        expect(stale.json).toMatchObject({ code: "VERSION_CONFLICT", error: expect.any(String) });
        await createRma(w, [{ serial: "PLAIN-1", date: "2026-01-01" }]);
        const plain = await call(POST, url, w.admin, { serial: "PLAIN-1" });
        expect(plain.status).toBe(422);
        expect(plain.json).toMatchObject({ code: "NOT_GRANDFATHERED" });
        const ok = await call(POST, url, w.admin, { serial: "GF-1001", expectedVersion: 2, note: "ok" });
        expect(ok.status).toBe(200);
        expect(ok.json.anchor.grandfathered.reviewed).toBe(true);
    });

    it("another firm's admin cannot review; the master admin names the firm", async () => {
        const { POST } = await import("@/app/api/firm-admin/serial-anchors/grandfathered/review/route");
        await flagTwo();
        const other = await seedFirm("Firm B");
        expect((await call(POST, url, other.admin, { serial: "GF-1001", firmId: w.firmId })).status).toBe(404);
        const m = await masterAdmin();
        expect((await call(POST, url, m, { serial: "GF-1001" })).json.code).toBe("FIRM_REQUIRED");
        expect((await call(POST, url, m, { serial: "GF-1001", firmId: w.firmId })).status).toBe(200);
    });

    it("the exceptions endpoint lists grandfathered serials, unreviewed first", async () => {
        const { GET } = await import("@/app/api/firm-admin/serial-anchors/exceptions/route");
        const { POST } = await import("@/app/api/firm-admin/serial-anchors/grandfathered/review/route");
        await flagTwo();
        await call(POST, url, w.admin, { serial: "GF-1001" });
        const res = await call(GET, "/api/firm-admin/serial-anchors/exceptions", w.admin);
        expect(res.status).toBe(200);
        expect(res.json.grandfathered.map((r: any) => [r.serial, r.reviewed])).toEqual([["GF-2002", false], ["GF-1001", true]]);
        expect(res.json.grandfathered[0]).toMatchObject({ firstRegistrationDate: "2025-01-10", keptDate: "2025-07-01", monthsLost: 4, keptJobCode: "K-GF-2002" });
        expect((await call(GET, "/api/firm-admin/serial-anchors/exceptions", w.emp)).status).toBe(403);
    });
});

describe("report v2 (16.8.3)", () => {
    async function fixtures() {
        const x = await seedContact(w, "Customer X");
        const y = await seedContact(w, "Customer Y");
        // a unit re-issued from X's chain (date 2026-01-01) to Y's chain (2026-05-05)
        await rma({ code: "R-1", contact: x, created: "2026-01-02", items: [{ serial: "RE-A001", date: "2026-01-01", status: "same_day_replacement" }], updates: [repl("RE-A001", "RE-9001", "2026-01-20")] });
        await rma({ code: "R-2", contact: y, created: "2026-05-06", items: [{ serial: "RE-B002", date: "2026-05-05", status: "same_day_replacement" }], updates: [repl("RE-B002", "RE-9001", "2026-05-20")] });
        // serials that look malformed: a note, and a one-character typo among five look-alikes
        for (const [i, serial] of ["TYP-0001", "TYP-0002", "TYP-0003", "TYP-0004", "TYP-0005", "TYP-000"].entries()) {
            await rma({ code: `T-${i}`, contact: x, created: "2026-02-01", status: "closed", items: [{ serial, date: "2026-01-01", status: "closed" }] });
        }
        await rma({ code: "N-1", contact: x, created: "2026-02-01", status: "closed", items: [{ serial: "SEE NOTE: ravi", date: "2026-01-01", status: "closed" }] });
        // a replaced serial that never had a job and was never issued: a typo signature
        await rma({ code: "L-1", contact: x, created: "2026-02-01", status: "closed", items: [{ serial: "REAL-1001", date: "2026-01-01", status: "same_day_replacement" }], updates: [repl("REAL-1OO1", "REAL-9999", "2026-02-02")] });
        // open job whose typed date differs from the anchor
        await rma({ code: "O-1", contact: x, created: "2026-03-01", status: "closed", items: [{ serial: "OP-1001", date: "2026-01-01", status: "closed" }] });
        await rma({ code: "O-2", contact: x, created: "2026-04-01", items: [{ serial: "OP-1001", date: "2026-03-30" }] });
        // placeholders and their counts
        await rma({ code: "P-1", contact: x, created: "2026-02-02", items: [{ serial: "HOLD", date: null }, { serial: "22222", date: null }, { serial: "hold", date: null }] });
    }

    it("has version 2, the enriched reissue hops, end-date columns, exception objects and the top placeholders", async () => {
        await fixtures();
        const dir = path.join(out, "v2");
        const r = run([`--confirm=${dbName()}`, `--out=${dir}`, "--run-id=v2a"]);
        expect(r.status, r.stderr).toBe(0);
        const rep = report(dir);
        expect(rep.summary.reportVersion).toBe(2);
        expect(Object.keys(rep.summary.categories)).toEqual(expect.arrayContaining(["malformed_serial", "would_change_open_job", "reissued_to_other_customer", "placeholder"]));

        expect(rep.reissues).toHaveLength(1);
        expect(rep.reissues[0]).toMatchObject({
            serial: "RE-9001",
            previous: { rootSerial: "RE-A001", rootDate: "2026-01-01", issueJobCode: "R-1", issueKind: "rma_same_day" },
            event: { issueKind: "rma_same_day", jobCode: "R-2", replacedSerial: "RE-B002", rootSerial: "RE-B002", rootDate: "2026-05-05" },
            dateShiftDays: 124, direction: "later", bigShift: false, closeDates: false,
        });
        expect(rep.reissues[0].event.eventAt).toBe("2026-05-20T10:00:00.000Z");
        expect(rep.reissues[0].ownRegistration).toBeNull();

        for (const cat of ["would_change_open_job", "malformed_serial", "placeholder"]) {
            for (const e of rep.exceptions[cat]) expect(e).toEqual(expect.objectContaining({ firmId: w.firmId, serial: expect.any(String), jobCodes: expect.any(Array), detail: expect.any(String) }));
        }
        const open = rep.exceptions.would_change_open_job.find((e: any) => e.serial === "OP-1001");
        expect(open.jobCodes).toEqual(["O-2"]);
        expect(open.detail).toContain("O-2@2026-03-30");

        const malformed = rep.exceptions.malformed_serial.map((e: any) => e.serial);
        expect(malformed).toEqual(expect.arrayContaining(["SEE NOTE: ravi", "TYP-000", "REAL-1OO1"]));
        expect(malformed).not.toContain("TYP-0003");

        const top = rep.topPlaceholders[w.firmId];
        expect(top[0]).toEqual({ value: "HOLD", count: 2 });
        expect(top).toContainEqual({ value: "22222", count: 1 });

        const row = rep.rows.find((x: any) => x.serial === "OP-1001");
        expect(row).toMatchObject({ warrantyMonths: 12, monthsAssumed: false, oldEndLatestJob: "2027-03-30", oldEndMax: "2027-03-30", newEnd: "2027-01-01", endShiftDays: -88, direction: "shrinks", grandfathered: "no", jobList: "O-1@2026-01-01 O-2@2026-03-30" });
        const csv = fs.readFileSync(path.join(dir, "report.csv"), "utf8").split("\n");
        const header = csv[0].split(",");
        expect(header).toEqual(expect.arrayContaining(["warrantyMonths", "oldEndLatestJob", "oldEndMax", "newEnd", "endShiftDays", "direction", "monthsLost", "grandfathered", "firstRegistrationDate", "keptDate", "firstJobCode", "keptJobCode", "jobList"]));
        const text = fs.readFileSync(path.join(dir, "report.json"), "utf8") + csv.join("\n");
        for (const secret of ["Customer X", "Customer Y", "Someone", "9876543210", "9811111111"]) expect(text).not.toContain(secret);
    });

    it("conflicting dates carry typedDates with job codes and validity", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "C-1", contact: x, created: "2026-02-01", status: "closed", items: [{ serial: "CF-1001", date: "2026-01-01", status: "closed" }] });
        await rma({ code: "C-2", contact: x, created: "2026-03-01", status: "closed", items: [{ serial: "CF-1001", date: "2026-02-15", status: "closed" }] });
        const dir = path.join(out, "conf");
        expect(run([`--confirm=${dbName()}`, `--out=${dir}`, "--run-id=cf1"]).status).toBe(0);
        const e = report(dir).exceptions.conflicting_dates.find((x: any) => x.serial === "CF-1001");
        expect(e.jobCodes).toEqual(["C-1", "C-2"]);
        expect(e.typedDates).toEqual([
            { jobCode: "C-1", createdAt: "2026-02-01T10:00:00.000Z", date: "2026-01-01", valid: true },
            { jobCode: "C-2", createdAt: "2026-03-01T10:00:00.000Z", date: "2026-02-15", valid: true },
        ]);
    });

    it("a dry run lists the anchors an apply would skip (created at run time), reading the real database", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "S-1", contact: x, created: "2026-01-02", items: [{ serial: "RT-1001", date: "2026-01-01" }] });
        await setMode(w, "on");
        const s = await svc();
        await s.resolveForRegistration({ firmId: w.firmId, serial: "RT-1001", typedDate: "2026-06-06", job: { kind: "rma", id: "live", code: "LIVE-1" } });
        const dir = path.join(out, "skipped");
        expect(run([`--confirm=${dbName()}`, `--out=${dir}`, "--run-id=sk2"]).status).toBe(0);
        const rep = report(dir);
        expect(rep.summary.counts.skippedRuntimeAnchorEvents).toBe(1);
        expect(rep.exceptions.skipped_runtime_anchor).toEqual([{ firmId: w.firmId, serial: "RT-1001", jobCodes: ["S-1"], jobs: [{ code: "S-1", kind: "rma", status: "in_for_service", open: true }], detail: expect.any(String) }]);
        expect(rep.rows.find((r: any) => r.serial === "RT-1001")).toBeUndefined();
    });
});

describe("backfill script guards (WS-CR-013)", () => {
    it.each([
        ["a run id with a path", ["--run-id=../x"]],
        ["a run id with a dot", ["--run-id=a.b"]],
        ["a run id that is too long", [`--run-id=${"a".repeat(33)}`]],
        ["a rollback id with a slash", ["--rollback=a/b"]],
    ])("refuses %s before connecting", (_n, extra) => {
        const r = run([`--confirm=${dbName()}`, ...(extra as string[])]);
        expect(r.status).toBe(2);
        expect(r.stderr).toContain("Refusing to run");
    });

    it("refuses a database name longer than 40 characters, so the scratch name can never be the real one", () => {
        const long = `${"d".repeat(41)}`;
        const r = run([`--confirm=${long}`], { MONGODB_DB: long });
        expect(r.status).toBe(2);
        expect(r.stderr).toContain("longer than 40");
    });

    it("refuses a run id that would make the scratch database name too long", () => {
        const name = "x".repeat(40);
        const r = run([`--confirm=${name}`, `--run-id=${"r".repeat(32)}`], { MONGODB_DB: name });
        expect(r.status).toBe(2);
        expect(r.stderr).toContain("scratch");
    });

    it("leaves no scratch database behind and never touches the real one in a dry run", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2026-01-02", items: [{ serial: "ZZ-1001", date: "2026-01-01" }] });
        expect(run([`--confirm=${dbName()}`, `--out=${path.join(out, "scratch")}`, "--run-id=sc1"]).status).toBe(0);
        const names = (await w.db.admin().listDatabases()).databases.map((d) => d.name);
        expect(names.some((n) => n.includes("__anchor_dryrun_sc1"))).toBe(false);
        expect(await anchors()).toHaveLength(0);
    });
});

void getDb;
void ({} as Actor);
