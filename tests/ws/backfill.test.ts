// scripts/backfill-serial-anchors.ts on synthetic legacy data: dry run, apply, idempotent rerun, rollback, safety refusals.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ObjectId } from "mongodb";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { day, getDb, resetAll, seedContact, seedFirm, type World } from "./helpers";

let w: World;
let out: string;
const TSX = path.resolve("node_modules/.bin/tsx");
const SCRIPT = path.resolve("scripts/backfill-serial-anchors.ts");

function run(args: string[], env: Record<string, string> = {}) {
    return spawnSync(TSX, [SCRIPT, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
}
const db = () => process.env.MONGODB_DB!;
const report = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "report.json"), "utf8"));

let n = 0;
const at = (d: string) => new Date(`${d}T10:00:00Z`);

async function rma(opts: { code: string; contact: string; created: string; status?: string; items: { serial: string; date: string | null; status?: string }[]; companyId?: ObjectId; updates?: any[] }) {
    const _id = new ObjectId();
    await w.db.collection("serviceRequests").insertOne({
        _id, firmId: w.firmOid, contactId: new ObjectId(opts.contact), rmaCode: opts.code, status: opts.status ?? "in_for_service", createdAt: at(opts.created), updatedAt: at(opts.created),
        servicedProducts: [{ productId: new ObjectId(w.productId), productName: "Split AC", companyId: opts.companyId ?? new ObjectId(w.companyId), companyName: "Acme", quantity: opts.items.length, items: opts.items.map((i) => ({ serialNumber: i.serial, problemDescription: "x", purchaseDate: i.date ? at(i.date) : null, inWarranty: true, serviceCharge: 0, status: i.status ?? "in_for_service" })) }],
        statusUpdates: opts.updates ?? [],
    });
    return _id;
}
const replUpdate = (oldSerial: string, newSerial: string, when: string) => ({ _id: new ObjectId(), status: "same_day_replacement", updatedAt: at(when), details: { item: oldSerial, replacements: [{ oldSerial, newSerial }] } });

beforeAll(() => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "anchor-bf-"));
});

beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Legacy Firm", "inherit"); // legacy data with no per-firm setting (an explicit "off" firm is skipped by the backfill)
    n = 0;
});

async function fixtures() {
    const x = await seedContact(w, "Customer X");
    const y = await seedContact(w, "Customer Y");
    // P1: two visits, different dates; the later visit typed an earlier date and is still open
    await rma({ code: "R-1", contact: x, created: "2026-03-01", status: "closed", items: [{ serial: "P1-1001", date: "2026-02-05", status: "closed" }] });
    await rma({ code: "R-2", contact: x, created: "2026-08-01", items: [{ serial: "p1-1001", date: "2026-01-10" }] });
    // chain A -> B (RMA) -> C (DOA)
    await rma({ code: "R-3", contact: x, created: "2026-03-01", status: "closed", items: [{ serial: "CH-A001", date: "2026-02-05", status: "same_day_replacement" }], updates: [replUpdate("CH-A001", "CH-B002", "2026-04-01")] });
    const ticket = new ObjectId();
    await w.db.collection("onSiteRequests").insertOne({ _id: ticket, firmId: w.firmOid, ticketId: "OS-2026-0001", status: "closed", createdAt: at("2026-06-01"), customerDetails: { name: "Customer X", phone: "9876543210" }, productDetails: { name: "Split AC", serialNumber: "CH-B002" }, billingDetails: { billingDate: at("2026-05-09") }, doaRequests: [{ _id: new ObjectId(), status: "delivered", deliveredAt: at("2026-07-01"), faultySerialNumber: "CH-B002", productName: "Split AC", replacement: { serialNumber: "CH-C003" } }] });
    // re-issue: unit RE-9001 replaces A for X, then B for Y
    await rma({ code: "R-4", contact: x, created: "2026-01-02", items: [{ serial: "RE-A001", date: "2026-01-01", status: "same_day_replacement" }], updates: [replUpdate("RE-A001", "RE-9001", "2026-01-20")] });
    await rma({ code: "R-5", contact: y, created: "2026-02-02", items: [{ serial: "RE-B002", date: "2026-02-01", status: "same_day_replacement" }], updates: [replUpdate("RE-B002", "RE-9001", "2026-05-20")] });
    // a loop and an undated root
    await rma({ code: "R-6", contact: x, created: "2026-01-02", items: [{ serial: "LP-1001", date: "2026-01-01", status: "same_day_replacement" }], updates: [replUpdate("LP-1001", "LP-2002", "2026-02-01")] });
    await rma({ code: "R-7", contact: x, created: "2026-02-02", items: [{ serial: "LP-2002", date: null, status: "same_day_replacement" }], updates: [replUpdate("LP-2002", "LP-1001", "2026-03-01")] });
    await rma({ code: "R-8", contact: x, created: "2026-02-02", items: [{ serial: "UND-0001", date: null }] });
    // placeholders, brand collision
    await rma({ code: "R-9", contact: x, created: "2026-02-02", items: [{ serial: "000", date: "2026-01-01" }, { serial: "NA", date: null }] });
    await rma({ code: "R-10", contact: x, created: "2026-02-03", items: [{ serial: "BR-1001", date: "2026-01-01" }] });
    await rma({ code: "R-11", contact: x, created: "2026-02-04", companyId: new ObjectId(), items: [{ serial: "BR-1001", date: "2026-02-02" }] });
    // service-centre swap of a live item (back_from_service says so) and one of a closed item (no such trail)
    const cn = "TC-2026-0001";
    const swapRma = await rma({ code: "R-12", contact: x, created: "2026-02-05", items: [{ serial: "SC-1001", date: "2026-01-15", status: "back_from_service" }], updates: [{ _id: new ObjectId(), status: "back_from_service", updatedAt: at("2026-03-10"), details: { item: "SC-1001", serviceCenterAction: "replaced", challanNumber: cn } }] });
    await w.db.collection("repairCycles").insertOne({ firmId: w.firmOid, serviceRequestId: swapRma, originalSerialNumber: "SC-1001", productId: new ObjectId(w.productId), cycleNumber: 1, status: "received", challanId: new ObjectId(), challanNumber: cn, action: "replaced", resultingSerialNumber: "SC-NEW1", receivedAt: at("2026-03-10") });
    const closedRma = await rma({ code: "R-13", contact: x, created: "2026-02-05", status: "closed", items: [{ serial: "SC-2002", date: "2026-01-15", status: "closed" }] });
    await w.db.collection("repairCycles").insertOne({ firmId: w.firmOid, serviceRequestId: closedRma, originalSerialNumber: "SC-2002", productId: new ObjectId(w.productId), cycleNumber: 1, status: "received", challanId: new ObjectId(), challanNumber: "TC-2026-0002", action: "replaced", resultingSerialNumber: "SC-NEW2", receivedAt: at("2026-03-12") });
    // direct sale of a unit that had an earlier customer
    await rma({ code: "R-14", contact: x, created: "2026-01-02", items: [{ serial: "DS-1001", date: "2025-12-01" }] });
    await w.db.collection("directStockBills").insertOne({ _id: new ObjectId(), firmId: w.firmOid, billNumber: "DSB-2026-0001", serialNumber: "DS-1001", productName: "Split AC", createdAt: at("2026-05-01"), customer: { name: "Buyer", phone: "9811111111" }, billing: { billDate: at("2026-05-01") } });
}

const anchors = async () => w.db.collection("serialPurchaseAnchors").find({}).toArray() as Promise<any[]>;
const anchor = async (key: string) => (await anchors()).find((a) => a.serialKey === key);

describe("dry run (the default)", () => {
    it("writes the report, touches nothing, and removes its scratch database", async () => {
        await fixtures();
        const dir = path.join(out, "dry");
        const before = JSON.stringify(await Promise.all(["serviceRequests", "onSiteRequests", "repairCycles", "directStockBills"].map((c) => w.db.collection(c).find({}).sort({ _id: 1 }).toArray())));
        const r = run([`--confirm=${db()}`, `--out=${dir}`, "--run-id=dry1"]);
        expect(r.status, r.stderr).toBe(0);
        expect(await anchors()).toHaveLength(0);
        expect(await w.db.collection("serialAnchorBackfillRuns").countDocuments()).toBe(0);
        const after = JSON.stringify(await Promise.all(["serviceRequests", "onSiteRequests", "repairCycles", "directStockBills"].map((c) => w.db.collection(c).find({}).sort({ _id: 1 }).toArray())));
        expect(after).toBe(before);
        const names = (await w.db.admin().listDatabases()).databases.map((d) => d.name);
        expect(names.some((n) => n.includes("__anchor_dryrun_dry1"))).toBe(false);

        const rep = report(dir);
        expect(rep.summary).toMatchObject({ mode: "dry-run", runId: "dry1" });
        const c = rep.summary.categories;
        expect(c.conflicting_dates).toBeGreaterThanOrEqual(1);
        expect(c.first_vs_earliest).toBeGreaterThanOrEqual(1);
        expect(c.would_change_open_job).toBeGreaterThanOrEqual(1);
        expect(c.reissued_to_other_customer).toBe(1);
        expect(c.cycle).toBe(1);
        expect(c.undated_chain).toBeGreaterThanOrEqual(1);
        expect(c.placeholder).toBe(2);
        expect(c.brand_collision).toBeGreaterThanOrEqual(1);
        expect(c.case_mismatch).toBeGreaterThanOrEqual(1);
        expect(c.unlinked_sc_swap).toBe(1);
        expect(c.inherit_changes).toBe(1);
        const rows: any[] = rep.rows;
        const row = (s: string) => rows.find((x) => x.serial.toUpperCase() === s);
        expect(row("P1-1001")).toMatchObject({ rootDate: "2026-02-05", kind: "root", source: "backfill", jobs: 2, spreadDays: 26 });
        expect(row("P1-1001").categories).toEqual(expect.arrayContaining(["conflicting_dates", "first_vs_earliest", "would_change_open_job", "case_mismatch"]));
        expect(row("CH-C003")).toMatchObject({ kind: "replacement", rootSerial: "CH-A001", rootDate: "2026-02-05", chain: "CH-A001 > CH-B002 > CH-C003" });
        expect(row("RE-9001")).toMatchObject({ rootSerial: "RE-B002", rootDate: "2026-02-01" });
        expect(rep.reissues).toEqual([expect.objectContaining({ serial: "RE-9001", fromRoot: "RE-A001", toRoot: "RE-B002" })]);
        expect(row("SC-NEW1")).toMatchObject({ kind: "replacement", rootSerial: "SC-1001" });
        expect(row("SC-NEW2")).toBeUndefined();
        expect(row("DS-1001")).toMatchObject({ rootDate: "2026-05-01" });
        expect(row("UND-0001")).toMatchObject({ rootDate: null });
        expect(row("LP-1001").kind).toBe("root");
        expect(fs.readFileSync(path.join(dir, "report.csv"), "utf8").split("\n")[0]).toMatch(/^firmId,serial,kind,rootSerial,rootDate,source,chain,jobs,categories,spreadDays,warrantyMonths,/);
        expect(fs.readFileSync(path.join(dir, "report.csv"), "utf8").split("\n")[0]).toMatch(/,jobKinds,openJobs,closedJobs,jobStates$/);
        // job kind and status on every list that names jobs
        const open = rep.exceptions.would_change_open_job.find((e: any) => e.serial.toUpperCase() === "P1-1001");
        expect(open.jobs).toEqual([{ code: "R-2", kind: "rma", status: "in_for_service", open: true }]);
        const conflicting = rep.exceptions.conflicting_dates.find((e: any) => e.serial.toUpperCase() === "P1-1001");
        expect(conflicting.jobs).toEqual([{ code: "R-1", kind: "rma", status: "closed", open: false }, { code: "R-2", kind: "rma", status: "in_for_service", open: true }]);
        expect(row("P1-1001")).toMatchObject({ jobKinds: "rma", openJobs: 1, closedJobs: 1, jobStates: "R-1:rma:closed:closed R-2:rma:in_for_service:open" });
        expect(row("CH-B002")).toMatchObject({ jobKinds: "on_site", closedJobs: 1, jobStates: "OS-2026-0001:on_site:closed:closed" });
        const reissue = rep.reissues[0];
        expect(reissue.previous.job).toEqual({ code: "R-4", kind: "rma", status: "in_for_service", open: true });
        expect(reissue.event.job).toEqual({ code: "R-5", kind: "rma", status: "in_for_service", open: true });
    });

    it("the report carries no customer names or phones", async () => {
        await fixtures();
        const dir = path.join(out, "pii");
        expect(run([`--confirm=${db()}`, `--out=${dir}`]).status).toBe(0);
        const text = fs.readFileSync(path.join(dir, "report.json"), "utf8") + fs.readFileSync(path.join(dir, "report.csv"), "utf8");
        for (const secret of ["Customer X", "Customer Y", "Buyer", "9876543210", "9811111111"]) expect(text).not.toContain(secret);
    });
});

describe("apply, rerun, rollback", () => {
    it("writes anchors tagged with the run, is idempotent, and rolls back by run id", async () => {
        await fixtures();
        const first = run([`--confirm=${db()}`, "--apply", `--out=${path.join(out, "a1")}`, "--run-id=run1"]);
        expect(first.status, first.stderr).toBe(0);
        const docs = await anchors();
        expect(docs.length).toBeGreaterThan(10);
        expect(docs.every((a) => a.backfillRunId === "run1")).toBe(true);
        expect(day((await anchor("P1-1001")).purchaseDate)).toBe("2026-02-05");
        expect((await anchor("CH-C003")).rootKey).toBe("CH-A001");
        expect((await anchor("RE-9001")).history.map((h: any) => h.action)).toEqual(["backfilled", "reissued"]);
        expect(await anchor("000")).toBeUndefined();
        expect(await anchor("LP-1001")).toMatchObject({ kind: "root" });
        expect(await w.db.collection("serialAnchorBackfillRuns").countDocuments({ runId: "run1" })).toBe(1);
        const snapshot = JSON.stringify(docs.sort((a, b) => a.serialKey.localeCompare(b.serialKey)));

        const second = run([`--confirm=${db()}`, "--apply", `--out=${path.join(out, "a2")}`, "--run-id=run2"]);
        expect(second.status, second.stderr).toBe(0);
        const again = (await anchors()).sort((a, b) => a.serialKey.localeCompare(b.serialKey));
        expect(JSON.stringify(again)).toBe(snapshot);
        expect(report(path.join(out, "a2")).summary.categories).toEqual(report(path.join(out, "a1")).summary.categories);

        const dryRb = run([`--confirm=${db()}`, "--rollback=run1"]);
        expect(dryRb.stdout).toContain("nothing deleted");
        expect(await anchors()).toHaveLength(docs.length);
        const rb = run([`--confirm=${db()}`, "--rollback=run1", "--apply"]);
        expect(rb.status, rb.stderr).toBe(0);
        expect(await anchors()).toHaveLength(0);
    });

    it("never overwrites an anchor created at run time, and keeps staff-edited anchors on rollback", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2026-01-01", items: [{ serial: "RT-1001", date: "2026-01-01" }] });
        await rma({ code: "R-2", contact: x, created: "2026-01-02", items: [{ serial: "ED-1001", date: "2026-01-02" }] });
        // a run-time (shadow) anchor with a different date
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { serialAnchorMode: "on" } });
        const svc = await import("@/lib/services/serialAnchor.service");
        await svc.resolveForRegistration({ firmId: w.firmId, serial: "RT-1001", typedDate: "2026-06-06", job: { kind: "rma", id: "live", code: "LIVE-1" } });
        expect(run([`--confirm=${db()}`, "--apply", `--out=${path.join(out, "rt")}`, "--run-id=run3"]).status).toBe(0);
        expect(day((await anchor("RT-1001")).purchaseDate)).toBe("2026-06-06");
        expect((await anchor("RT-1001")).backfillRunId).toBeUndefined();
        expect(report(path.join(out, "rt")).summary.counts.skippedRuntimeAnchorEvents).toBe(1);
        // staff correct ED-1001; rollback keeps it
        await svc.correct({ firmId: w.firmId, serial: "ED-1001", purchaseDate: "2026-01-01", reason: "invoice found later", actor: { id: w.admin.id, name: "a" } });
        expect(run([`--confirm=${db()}`, "--rollback=run3", "--apply"]).status).toBe(0);
        expect(await anchor("ED-1001")).toBeDefined();
        expect(await anchor("RT-1001")).toBeDefined();
    });
});

describe("safety refusals", () => {
    it.each([
        ["no --confirm", [], {}],
        ["a wrong --confirm", ["--confirm=smart-care"], {}],
        ["a remote host", [`--confirm=${process.env.MONGODB_DB}`], { MONGODB_URI: "mongodb://db.example.com:27017/?replicaSet=rs0" }],
        ["a remote host with a decoy local name", [`--confirm=${process.env.MONGODB_DB}`], { MONGODB_URI: "mongodb://127.0.0.1.evil.example:27017/" }],
    ])("refuses %s with exit code 2 before connecting", (_name, args, env) => {
        const r = run(args as string[], env as Record<string, string>);
        expect(r.status).toBe(2);
        expect(r.stderr).toContain("Refusing to run");
    });

    it("--apply alone is not enough either", () => {
        expect(run(["--apply"]).status).toBe(2);
    });
});

describe("firms left out and the malformed-serial check", () => {
    it("--exclude-firms and a per-firm off setting leave a firm out, shown only as counts", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2026-01-01", items: [{ serial: "KEEP-1001", date: "2026-01-01" }] });
        const sep = await seedFirm("Separate", "inherit");
        const dummy = await seedFirm("Dummy", "inherit");
        const off = await seedFirm("Off Firm", "off");
        for (const [f, serial] of [[sep, "SEP-1001"], [dummy, "DUM-1001"], [off, "OFF-1001"]] as const) {
            const c = await seedContact(f, "Other");
            await f.db.collection("serviceRequests").insertOne({ _id: new ObjectId(), firmId: f.firmOid, contactId: new ObjectId(c), rmaCode: `X-${serial}`, status: "in_for_service", createdAt: at("2026-01-01"), updatedAt: at("2026-01-01"), servicedProducts: [{ productId: new ObjectId(f.productId), productName: "P", companyId: new ObjectId(f.companyId), companyName: "Acme", quantity: 1, items: [{ serialNumber: serial, problemDescription: "x", purchaseDate: at("2026-01-01"), inWarranty: true, serviceCharge: 0, status: "in_for_service" }] }], statusUpdates: [] });
        }
        const dir = path.join(out, "excl");
        const r = run([`--confirm=${db()}`, `--exclude-firms=${sep.firmId},${dummy.firmId}`, `--out=${dir}`, "--run-id=excl1"]);
        expect(r.status, r.stderr).toBe(0);
        const rep = report(dir);
        expect(rep.summary.counts).toMatchObject({ firms: 1, firmsExcluded: 2, firmsOff: 1 });
        const text = fs.readFileSync(path.join(dir, "report.json"), "utf8");
        expect(rep.rows.map((x: any) => x.serial)).toEqual(["KEEP-1001"]);
        for (const id of [sep.firmId, dummy.firmId, off.firmId]) expect(text).not.toContain(id);

        const applied = run([`--confirm=${db()}`, "--apply", `--exclude-firms=${sep.firmId},${dummy.firmId}`, `--out=${path.join(out, "excl-a")}`, "--run-id=excl2"]);
        expect(applied.status, applied.stderr).toBe(0);
        expect((await anchors()).map((a) => a.serialKey)).toEqual(["KEEP-1001"]);
    });

    it("refuses --exclude-firms that are not firm ids", () => {
        const r = run([`--confirm=${db()}`, "--exclude-firms=nope"]);
        expect(r.status).toBe(2);
        expect(r.stderr).toContain("--exclude-firms");
    });

    it("flags a lone odd-length serial but not a length that several serials of the same shape share", async () => {
        const x = await seedContact(w, "Customer X");
        const mk = (prefix: string, tail: number, n: number, from: number) => Array.from({ length: n }, (_, i) => ({ serial: prefix + String(from + i).padStart(tail, "0"), date: "2026-01-01" }));
        // prefix ZQ1234 (6 chars): 20 serials of length 18, 2 of length 19 (a real label format), 1 of length 17 (a lone outlier)
        await rma({ code: "R-1", contact: x, created: "2026-02-01", items: [...mk("ZQ1234", 12, 20, 1), ...mk("ZQ1234", 13, 2, 500), ...mk("ZQ1234", 11, 1, 900)] });
        const dir = path.join(out, "mal");
        expect(run([`--confirm=${db()}`, `--out=${dir}`, "--run-id=mal1"]).status).toBe(0);
        const rows: any[] = report(dir).rows;
        const malformed = rows.filter((r) => r.categories.includes("malformed_serial")).map((r) => r.serial);
        expect(malformed).toEqual(["ZQ1234" + "900".padStart(11, "0")]);
        const entry = report(dir).exceptions.malformed_serial[0];
        expect(entry.jobs).toEqual([{ code: "R-1", kind: "rma", status: "in_for_service", open: true }]);
    });
});

describe("job kind and status on the exception lists", () => {
    it("splits open from closed for invalid dates and notes direct bills", async () => {
        const x = await seedContact(w, "Customer X");
        await rma({ code: "R-1", contact: x, created: "2026-03-01", status: "closed", items: [{ serial: "IV-1001", date: "1999-05-05", status: "closed" }] });
        await rma({ code: "R-2", contact: x, created: "2026-03-02", items: [{ serial: "IV-2002", date: "1999-05-05" }] });
        await w.db.collection("directStockBills").insertOne({ _id: new ObjectId(), firmId: w.firmOid, billNumber: "DSB-1", serialNumber: "IV-3003", productName: "Split AC", createdAt: at("2026-05-01"), customer: { name: "Buyer", phone: "9811111111" }, billing: { billDate: at("2026-05-01") } });
        const dir = path.join(out, "jobs");
        expect(run([`--confirm=${db()}`, `--out=${dir}`, "--run-id=jobs1"]).status).toBe(0);
        const rep = report(dir);
        const byCode = (code: string) => rep.exceptions.invalid_date.find((e: any) => e.jobCodes.includes(code)).jobs;
        expect(byCode("R-1")).toEqual([{ code: "R-1", kind: "rma", status: "closed", open: false }]);
        expect(byCode("R-2")).toEqual([{ code: "R-2", kind: "rma", status: "in_for_service", open: true }]);
        const sale = rep.rows.find((r: any) => r.serial === "IV-3003");
        expect(sale).toMatchObject({ jobKinds: "direct_bill", openJobs: 0, closedJobs: 1, jobStates: "DSB-1:direct_bill:billed:closed" });
    });
});

describe("scripts/set-firm-anchor-mode-off.ts", () => {
    const HELPER = path.resolve("scripts/set-firm-anchor-mode-off.ts");
    const helper = (args: string[], env: Record<string, string> = {}) => spawnSync(TSX, [HELPER, ...args], { env: { ...process.env, ...env }, encoding: "utf8" });
    const mode = async (f: World) => (await w.db.collection("firms").findOne({ _id: f.firmOid }))?.serialAnchorMode;

    it("shows by default, writes only with --apply, and only the named firms", async () => {
        const a = await seedFirm("A", "on");
        const b = await seedFirm("B", "on");
        const ghost = new ObjectId().toString();
        const dry = helper([`--confirm=${db()}`, `--firms=${a.firmId},${ghost}`]);
        expect(dry.status, dry.stderr).toBe(0);
        expect(await mode(a)).toBe("on");
        const done = helper([`--confirm=${db()}`, `--firms=${a.firmId},${ghost}`, "--apply"]);
        expect(done.status, done.stderr).toBe(0);
        expect(done.stdout).toContain("not found, skipped");
        expect(await mode(a)).toBe("off");
        expect(await mode(b)).toBe("on");
    });

    it.each([
        ["no --confirm", ["--firms=64b000000000000000000000"], {}],
        ["a wrong --confirm", ["--confirm=smart-care", "--firms=64b000000000000000000000"], {}],
        ["a remote host", [`--confirm=${process.env.MONGODB_DB}`, "--firms=64b000000000000000000000", "--apply"], { MONGODB_URI: "mongodb://db.example.com:27017/?replicaSet=rs0" }],
        ["no firms", [`--confirm=${process.env.MONGODB_DB}`], {}],
        ["a bad firm id", [`--confirm=${process.env.MONGODB_DB}`, "--firms=nope"], {}],
    ])("refuses %s with exit code 2", (_n, args, env) => {
        const r = helper(args as string[], env as Record<string, string>);
        expect(r.status).toBe(2);
        expect(r.stderr).toContain("Refusing to run");
    });
});

void execFileSync;
void getDb;
