// R3 wave A, QA final check (fix round 2): customer rule (b) by repair phone, single winner on concurrent imports, undo heartbeat.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { exportFirm, importFirm, ObjectMissing, TransferRefused, undoImport, UNDO_QUIET_MS, type TargetStorage } from "@/lib/services/firmTransfer.service";
import { getStorageConfig } from "@/lib/storage/config";
import { getDb } from "../../../ws/helpers";
import { envBegin, envEnd, seedInstall } from "./world";

const URI = process.env.WS_TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27019/?replicaSet=rs0";
const SRC = `${process.env.WS_TEST_MONGODB_DB ?? "r3qj_test"}`.replace(/_test$/, "") + "_src_test";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(URI) || URI.includes(":27018")) throw new Error("needs the local test replica set (never 27018)");

class MemoryStorage implements TargetStorage {
    objects = new Map<string, Buffer>();
    async stat(n: string) { const b = this.objects.get(n); if (!b) throw new ObjectMissing(n); return { size: b.length }; }
    async read(n: string) { const b = this.objects.get(n); if (!b) throw new ObjectMissing(n); return Readable.from([b]); }
    async write(n: string, body: Readable) { const c: Buffer[] = []; for await (const x of body) c.push(Buffer.from(x)); this.objects.set(n, Buffer.concat(c)); }
    async remove(n: string) { this.objects.delete(n); }
}

let client: MongoClient; let src: Db; let dst: Db; let acceptedBases: string[] = [];
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "r3z-")); dirs.push(d); return d; };
const storage = new MemoryStorage();
const NEW_BASE = "https://files.lifetime.test/smart-care";
const P = { contactOnly: "9876600001", repairViaContact: "9876600002", otherFirmRepair: "9876600003", onSite: "9876600004", onSiteAlt: "9876600005", ghostRepair: "9876600006", referenced: "9876600007" };

async function seed() {
    const firm = new ObjectId(), other = new ObjectId();
    await src.collection("firms").insertMany([{ _id: firm, name: "Acme", type: "distributor" }, { _id: other, name: "Rival", type: "distributor" }]);
    const mk = (phone: string, name: string) => ({ _id: new ObjectId(), firmId: null, role: "customer", name, email: `${name}@x.test`, phone, status: "active", createdAt: new Date() });
    const ids: Record<string, ObjectId> = {};
    const custs = Object.entries(P).filter(([k]) => k !== "ghostRepair").map(([k, phone]) => { const c = mk(phone, k); ids[k] = c._id; return c; });
    await src.collection("users").insertMany(custs);
    const cA = new ObjectId(), cOther = new ObjectId();
    await src.collection("contacts").insertMany([
        { _id: new ObjectId(), firmId: firm, name: "co", phone: P.contactOnly },
        { _id: cA, firmId: firm, name: "rv", phone: P.repairViaContact },
        { _id: cOther, firmId: other, name: "of", phone: P.otherFirmRepair },
    ]);
    await src.collection("serviceRequests").insertMany([
        { firmId: firm, rmaNumber: "A1", contactId: cA },
        { firmId: other, rmaNumber: "B1", contactId: cOther },
    ]);
    await src.collection("onSiteRequests").insertMany([
        { firmId: firm, ticket: "T1", customerDetails: { phone: P.onSite, alternatePhone: P.onSiteAlt } },
        { firmId: firm, ticket: "T2", customerDetails: { phone: P.ghostRepair } },
        { firmId: other, ticket: "T3", customerDetails: { phone: P.otherFirmRepair } },
    ]);
    await src.collection("preServiceRequests").insertOne({ firmId: firm, customerUserId: ids.referenced, code: "P1" });
    return { firm, ids };
}
const freshInstall = async () => { const i = await seedInstall(); await dst.collection("users").deleteMany({ _id: { $in: [i.admin.id, i.employee.id, i.otherFirmAdmin.id] } }); await dst.collection("firms").deleteOne({ _id: i.otherFirmId }); return i; };
const exp = (firm: ObjectId, out: string | null) => exportFirm({ db: src, storage, firmId: firm.toString(), outDir: out, storageBases: acceptedBases });
const imp = (dir: string, extra: Partial<Parameters<typeof importFirm>[0]> = {}) => importFirm({ db: dst, expectedDb: dst.databaseName, storage: new MemoryStorage(), dir, targetBase: NEW_BASE, execute: true, edition: "single-firm", ...extra });
const dump = async (db: Db) => JSON.stringify((await Promise.all((await db.listCollections().toArray()).filter((c) => !/^firmImport/.test(c.name)).map(async (c) => { const d = await db.collection(c.name).find({}).sort({ _id: 1 }).toArray(); return d.length ? [c.name, d] : null; }))).filter(Boolean));

beforeAll(async () => { client = await MongoClient.connect(URI); src = client.db(SRC); dst = await getDb(); envBegin(); ({ acceptedBases } = getStorageConfig()); });
afterAll(async () => { envEnd(); await src.dropDatabase(); await client.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
beforeEach(async () => { await src.dropDatabase(); });

describe("customer rule (b): repairs by phone", () => {
    it("contact-only: not moved; repair via the firm's contact, on-site primary phone, reference: moved; an alternate phone and another firm's repair: not moved", async () => {
        const { firm, ids } = await seed();
        const out = tmp();
        const { manifest } = await exp(firm, out);
        await freshInstall();
        await imp(out);
        const moved = new Set((await dst.collection("users").find({ role: "customer" }).toArray()).map((u) => String(u._id)));
        expect(moved.has(String(ids.contactOnly)), "contact-only").toBe(false);
        expect(moved.has(String(ids.otherFirmRepair)), "another firm's repair").toBe(false);
        for (const k of ["repairViaContact", "onSite", "referenced"]) expect(moved.has(String(ids[k])), k).toBe(true);
        expect(moved.has(String(ids.onSiteAlt)), "alternate phone (R1): not a qualifying repair phone").toBe(false);
        expect(moved.size).toBe(3);
        expect(manifest.collections.customers).toBe(3);
        const summary = (manifest as unknown as { customers?: Record<string, number> }).customers ?? (manifest as unknown as { skipped?: { customers?: Record<string, number> } }).skipped?.customers;
        expect(summary ? JSON.stringify(summary) : "").toMatch(/moved/); // counts are reported
        expect(JSON.stringify(await dst.collection("users").find({}).toArray())).not.toContain(P.contactOnly);
    });
});

describe("concurrent imports and undo heartbeat", () => {
    it("two imports at once: exactly one wins; the loser touches nothing (target equals a single clean import)", async () => {
        const { firm } = await seed();
        const out = tmp();
        await exp(firm, out);
        await freshInstall();
        const results = await Promise.allSettled([imp(out), imp(out), imp(out)]);
        const wins = results.filter((r) => r.status === "fulfilled").length;
        expect(wins, results.map((r) => (r.status === "rejected" ? String(r.reason).slice(0, 120) : "ok")).join(" | ")).toBe(1);
        const after = await dump(dst);
        expect(await dst.collection("firmImports").countDocuments({ status: "running" })).toBe(0);
        expect(await dst.collection("firmImports").countDocuments({ status: "done" })).toBe(1);
        // compare with a clean single import into a reset install
        await freshInstall();
        await imp(out);
        const clean = await dump(dst);
        expect(JSON.parse(after).map((x: [string, unknown[]]) => [x[0], x[1].length])).toEqual(JSON.parse(clean).map((x: [string, unknown[]]) => [x[0], x[1].length]));
    });

    function hangingDb(real: Db, collection: string, method: string): Db {
        return new Proxy(real, {
            get(t, prop, r) {
                if (prop !== "collection") { const v = Reflect.get(t, prop, r); return typeof v === "function" ? v.bind(t) : v; }
                return (name: string) => {
                    const col = t.collection(name);
                    if (name !== collection) return col;
                    return new Proxy(col, { get(c, m) { const v = (c as never as Record<string, unknown>)[m as string]; if (m === method) return () => new Promise(() => undefined); return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(c) : v; } });
                };
            },
        }) as Db;
    }
    const killedImport = async (out: string) => {
        void importFirm({ db: hangingDb(dst, "serviceRequests", "insertMany"), expectedDb: dst.databaseName, storage: new MemoryStorage(), dir: out, targetBase: NEW_BASE, execute: true, edition: "single-firm" }).catch(() => undefined);
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline && !(await dst.collection("contacts").countDocuments({}))) await new Promise((r) => setTimeout(r, 50));
        return (await dst.collection("firmImports").find({ status: "running" }).toArray())[0];
    };

    it("undo of a run with a fresh heartbeat is refused (nothing removed); a stale one, or --force-undo, proceeds and restores a fresh install", async () => {
        const { firm } = await seed();
        const out = tmp();
        await exp(firm, out);
        await freshInstall();
        const fresh = await dump(dst);
        const rec = await killedImport(out);
        expect(rec?.heartbeatAt).toBeInstanceOf(Date);
        const after = await dump(dst);
        const base = { db: dst, expectedDb: dst.databaseName, storage: new MemoryStorage(), importId: String(rec._id), execute: true };
        await expect(undoImport(base)).rejects.toThrow(/may still be running|--force-undo/);
        await expect(undoImport({ ...base, execute: false })).rejects.toBeInstanceOf(TransferRefused);
        await expect(undoImport({ ...base, now: new Date(Date.now() + UNDO_QUIET_MS - 20_000) })).rejects.toBeInstanceOf(TransferRefused);
        expect(await dump(dst)).toBe(after); // refusals removed nothing
        // stale heartbeat: pin it two and a half minutes into the past (a really dead run stops beating)
        await dst.collection("firmImports").updateOne({ _id: rec._id }, { $set: { heartbeatAt: new Date(Date.now() - UNDO_QUIET_MS - 30_000) } });
        const done = await undoImport({ ...base, now: new Date() });
        expect(done.executed).toBe(true);
        expect(await dump(dst)).toBe(fresh);
        // --force-undo with a fresh heartbeat
        const rec2 = await killedImport(out);
        expect((await undoImport({ ...base, importId: String(rec2._id), forceUndo: true })).executed).toBe(true);
        expect(await dump(dst)).toBe(fresh);
    });
});
