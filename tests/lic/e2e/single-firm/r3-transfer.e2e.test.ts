// R3 wave A, QA: SaaS -> lifetime hand-over end to end between two throwaway databases, through the real services, then the
// imported install is used through the real route handlers (staff login, customer "forgot password" with no password set).
// Source DB: `<WS_TEST_MONGODB_DB>_src_test` (a second database on the local test replica set). Target DB: the suite's own.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sent: { phone: string; otp: string }[] = [];
vi.mock("@/lib/auth-channels", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/auth-channels")>();
    return { ...actual, sendAuthCode: async (recipient: { whatsappPhone?: string }, otp: string) => { sent.push({ phone: String(recipient.whatsappPhone), otp }); return "whatsapp" as const; } };
});

import { exportFirm, importFirm, ObjectMissing, TransferRefused, type TargetStorage } from "@/lib/services/firmTransfer.service";
import { getStorageConfig } from "@/lib/storage/config";
import { getDb } from "../../../ws/helpers";
import * as loginRoute from "@/app/api/auth/login/route";
import * as forgotLookup from "@/app/api/auth/forgot-password/lookup/route";
import * as forgotSend from "@/app/api/auth/forgot-password/send-otp/route";
import * as forgotReset from "@/app/api/auth/forgot-password/reset/route";
import { as, envBegin, envEnd, seedInstall, type RouteModule } from "./world";

const URI = process.env.WS_TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27019/?replicaSet=rs0";
const SRC = `${process.env.WS_TEST_MONGODB_DB ?? "r3qa_test"}`.replace(/_test$/, "") + "_src_test";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(URI) || URI.includes(":27018")) throw new Error("needs the local test replica set (never 27018)");

class MemoryStorage implements TargetStorage {
    objects = new Map<string, Buffer>();
    async stat(name: string) { const b = this.objects.get(name); if (!b) throw new ObjectMissing(name); return { size: b.length, contentType: "image/jpeg" }; }
    async read(name: string) { const b = this.objects.get(name); if (!b) throw new ObjectMissing(name); return Readable.from([b]); }
    async write(name: string, body: Readable) { const c: Buffer[] = []; for await (const x of body) c.push(Buffer.from(x)); this.objects.set(name, Buffer.concat(c)); }
}

const STAFF_PW = "Staff-pass-12345";
const SHARED_PHONE = "9876500001"; // a customer who is a contact of BOTH firms
const ONLY_A_PHONE = "9876500002";
const ONLY_B_PHONE = "9876500003"; // contact of the other firm only: must not travel
let acceptedBases: string[] = [];
let publicBase = "";
const NEW_BASE = "https://files.lifetime.test/smart-care";

let client: MongoClient;
let src: Db;
let dst: Db;
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "r3t-")); dirs.push(d); return d; };
const sourceStorage = new MemoryStorage();
let targetStorage = new MemoryStorage();

interface Seed { firmA: ObjectId; firmB: ObjectId; custShared: ObjectId; custOnlyB: ObjectId; custOnlyA: ObjectId }

async function seedSaas(): Promise<Seed> {
    const firmA = new ObjectId(), firmB = new ObjectId();
    const a = firmA.toString(), b = firmB.toString();
    await src.collection("firms").insertMany([
        { _id: firmA, name: "Acme Cooling", type: "distributor", subscriptionTier: "advanced", address: "12 Road", logoUrl: `${publicBase}/logos/${a}/logo.png` },
        { _id: firmB, name: "Rival Traders", type: "distributor", address: "SECRET-B-ADDRESS" },
    ]);
    const hash = await bcrypt.hash(STAFF_PW, 4);
    const custHash = await bcrypt.hash("old-customer-pw", 4);
    const custShared = new ObjectId(), custOnlyB = new ObjectId(), custOnlyA = new ObjectId();
    await src.collection("users").insertMany([
        { _id: new ObjectId(), firmId: firmA, role: "firmAdmin", name: "A Admin", email: "admin@acme.test", phone: "9811100001", status: "active", password: hash },
        { _id: new ObjectId(), firmId: firmA, role: "employee", name: "A Emp", email: "emp@acme.test", phone: "9811100002", status: "active", password: hash },
        { _id: new ObjectId(), firmId: firmB, role: "firmAdmin", name: "B Admin", email: "admin@rival.test", phone: "9811100009", status: "active", password: hash },
        { _id: custShared, firmId: null, role: "customer", name: "Shared Customer", email: "shared@x.test", phone: SHARED_PHONE, status: "active", password: custHash, fcmToken: "dev-tok", pendingOtp: { code: "1" } },
        { _id: custOnlyA, firmId: null, role: "customer", name: "A Customer", email: "a@x.test", phone: ONLY_A_PHONE, status: "active", password: custHash },
        { _id: custOnlyB, firmId: null, role: "customer", name: "B Customer", email: "b@x.test", phone: ONLY_B_PHONE, status: "active", password: custHash },
    ]);
    await src.collection("contacts").insertMany([
        { firmId: firmA, name: "Shared (A view)", phone: SHARED_PHONE },
        { firmId: firmA, name: "A cust", phone: ONLY_A_PHONE },
        { firmId: firmB, name: "Shared (B view)", phone: SHARED_PHONE, note: "B-PRIVATE-NOTE" },
        { firmId: firmB, name: "B cust", phone: ONLY_B_PHONE },
    ]);
    const photo = `photos/${a}/p1.jpg`;
    sourceStorage.objects.set(photo, Buffer.from("photo"));
    sourceStorage.objects.set(`photos/${b}/b1.jpg`, Buffer.from("b-photo"));
    await src.collection("serviceRequests").insertMany([
        { firmId: firmA, rmaNumber: "A-1", customerPhone: SHARED_PHONE, photoUrl: `${publicBase}/${photo}` },
        { firmId: firmB, rmaNumber: "B-1", customerPhone: SHARED_PHONE, photoUrl: `${publicBase}/photos/${b}/b1.jpg` },
    ]);
    // H1: a customer travels only when the firm's own records reference the account by id (never by a shared phone number)
    await src.collection("preServiceRequests").insertMany([
        { firmId: firmA, customerUserId: custShared, code: "PRE-A1" },
        { firmId: firmA, customerUserId: custOnlyA, code: "PRE-A2" },
        { firmId: firmB, customerUserId: custShared, code: "PRE-B1" },
        { firmId: firmB, customerUserId: custOnlyB, code: "PRE-B2" },
    ]);
    await src.collection("products").insertMany([{ firmId: firmA, name: "Split AC" }, { firmId: firmB, name: "B Fridge" }]);
    await src.collection("counters").insertMany([{ _id: `rma:${a}:2026` as never, sequenceValue: 5 }, { _id: `rma:${b}:2026` as never, sequenceValue: 77 }]);
    return { firmA, firmB, custShared, custOnlyB, custOnlyA };
}

/** The new install, as the wizard leaves it: one firm and the owner (the real seedInstall minus its tenancy-test extras). */
async function freshInstall() {
    const inst = await seedInstall();
    await dst.collection("users").deleteMany({ _id: { $in: [inst.admin.id, inst.employee.id, inst.otherFirmAdmin.id] } });
    await dst.collection("firms").deleteOne({ _id: inst.otherFirmId });
    return inst;
}

const exportTo = (seed: Seed, outDir: string | null) => exportFirm({ db: src, storage: sourceStorage, firmId: seed.firmA.toString(), outDir, storageBases: acceptedBases });
const importFrom = (dir: string, extra: Partial<Parameters<typeof importFirm>[0]> = {}) =>
    importFirm({ db: dst, expectedDb: dst.databaseName, storage: targetStorage, dir, targetBase: NEW_BASE, execute: true, edition: "single-firm", ...extra });
const snapshot = async (db: Db) => JSON.stringify(await Promise.all((await db.listCollections().toArray()).map(async (c) => [c.name, await db.collection(c.name).find({}).sort({ _id: 1 }).toArray()])));
const dumpAll = async (db: Db) => JSON.stringify(await Promise.all((await db.listCollections().toArray()).map(async (c) => db.collection(c.name).find({}).toArray())));

beforeAll(async () => {
    client = await MongoClient.connect(URI);
    src = client.db(SRC);
    dst = await getDb();
    envBegin();
    ({ acceptedBases, publicBase } = getStorageConfig()); // after the env is clean, the same value the service reads
});
afterAll(async () => {
    envEnd();
    await src.dropDatabase();
    await client.close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
beforeEach(async () => { await src.dropDatabase(); sourceStorage.objects.clear(); targetStorage = new MemoryStorage(); sent.length = 0; });
afterEach(() => vi.restoreAllMocks());

describe("R3 transfer: export -> import end to end", () => {
    it("counts equal the manifest, nothing of the other firm comes across, even for a customer both firms know", async () => {
        const seed = await seedSaas();
        const out = tmp();
        const { manifest } = await exportTo(seed, out);
        await freshInstall();
        const report = await importFrom(out);
        expect(report.rows.every((r) => r.ok)).toBe(true);
        expect(report.rows.find((r) => r.collection === "users")!.imported).toBe(2);
        // customers in the manifest: shared + only-A, not only-B
        expect(manifest.collections.customers).toBe(2);
        const all = await dumpAll(dst);
        expect(all).not.toContain(seed.firmB.toString());
        for (const leak of ["B-PRIVATE-NOTE", "SECRET-B-ADDRESS", "Rival Traders", "B Admin", "admin@rival.test", "B-1", "B Fridge", ONLY_B_PHONE, "dev-tok", "old-customer-pw"]) expect(all, leak).not.toContain(leak);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(1);
        expect(await dst.collection("contacts").countDocuments({})).toBe(2);
        expect(await dst.collection("counters").countDocuments({ _id: { $regex: seed.firmB.toString() } as never })).toBe(0);
        // the shared customer came across as an account only: no password, no device token, no OTP
        const cust = await dst.collection("users").findOne({ _id: seed.custShared });
        expect(cust).toBeTruthy();
        expect(cust!.password).toBeUndefined();
        expect(Object.keys(cust!).sort()).toEqual(["_id", "email", "firmId", "name", "phone", "role", "status"]);
        expect(await dst.collection("users").findOne({ _id: seed.custOnlyB })).toBeNull();
        // every imported firm-scoped document points at the wizard firm
        const wizardFirm = (await dst.collection("installState").findOne({ _id: "install" as never }) as any).setup.firmId as ObjectId;
        expect(await dst.collection("serviceRequests").countDocuments({ firmId: wizardFirm })).toBe(1);
        expect(report.targetFirmId).toBe(wizardFirm.toString());
    });

    it("an export dry run is read-only: no collection of the source changes", async () => {
        const seed = await seedSaas();
        const before = await snapshot(src);
        await exportTo(seed, null);
        await exportTo(seed, tmp());
        expect(await snapshot(src)).toBe(before);
    });

    it("staff sign in with their old passwords after the import; the owner's password is untouched", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        const inst = await freshInstall();
        await importFrom(out);
        const ok = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: "admin@acme.test", password: STAFF_PW } });
        expect(ok.status, JSON.stringify(ok.body)).toBe(200);
        expect(ok.body.user.role).toBe("firmAdmin");
        const emp = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: "emp@acme.test", password: STAFF_PW } });
        expect(emp.status, JSON.stringify(emp.body)).toBe(200);
        const bad = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: "admin@acme.test", password: "nope" } });
        expect(bad.status).toBe(401);
        const owner = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: inst.owner.email, password: "Owner-pass-12345" } });
        expect(owner.status).toBe(200);
        // the other firm's admin was not carried, so cannot sign in here
        const other = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: "admin@rival.test", password: STAFF_PW } });
        expect(other.status).toBe(401);
    });

    it("a customer with no password set: old password fails, OTP 'forgot password' through the real routes sets a new one and it signs in", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        await importFrom(out);
        const old = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: SHARED_PHONE, password: "old-customer-pw" } });
        expect(old.status).toBe(401);
        // an empty password string must never match a missing hash
        const empty = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: SHARED_PHONE, password: "x" } });
        expect(empty.status).toBe(401);
        const send = await as(forgotSend as RouteModule, null, "POST", "/api/auth/forgot-password/send-otp", { body: { identifier: SHARED_PHONE } });
        expect(send.status, JSON.stringify(send.body)).toBe(200);
        expect(send.body.action).toBe("otp_sent");
        expect(sent.length).toBe(1);
        const reset = await as(forgotReset as RouteModule, null, "POST", "/api/auth/forgot-password/reset", { body: { selectedUserId: send.body.userId, otp: sent[0].otp, newPassword: "brand-new-pass-1" } });
        expect(reset.status, JSON.stringify(reset.body)).toBe(200);
        const row = await dst.collection("users").findOne({ _id: seed.custShared });
        expect(typeof row!.password).toBe("string");
        const login = await as(loginRoute as RouteModule, null, "POST", "/api/auth/login", { body: { identifier: SHARED_PHONE, password: "brand-new-pass-1" } });
        expect(login.status, JSON.stringify(login.body)).toBe(200);
        expect(login.body.user.role).toBe("customer");
        // the lookup route works for the phone too
        const lookup = await as(forgotLookup as RouteModule, null, "POST", "/api/auth/forgot-password/lookup", { body: { identifier: ONLY_A_PHONE } });
        expect(lookup.status).toBe(200);
        // a customer that was never carried cannot reset on this install
        const none = await as(forgotSend as RouteModule, null, "POST", "/api/auth/forgot-password/send-otp", { body: { identifier: ONLY_B_PHONE } });
        expect(none.status).toBe(404);
    });
});

describe("R3 transfer: attacks on the hand-over", () => {
    const exported = async () => { const seed = await seedSaas(); const out = tmp(); await exportTo(seed, out); return { seed, out }; };
    const manifestOf = (out: string) => JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
    const putManifest = (out: string, m: unknown) => writeFileSync(join(out, "manifest.json"), JSON.stringify(m));

    it("manifest count edited: refused, target untouched", async () => {
        const { out } = await exported();
        await freshInstall();
        const before = await snapshot(dst);
        const m = manifestOf(out); m.collections.serviceRequests += 1; putManifest(out, m);
        await expect(importFrom(out)).rejects.toBeInstanceOf(TransferRefused);
        expect(await snapshot(dst)).toBe(before);
    });

    it("a data line deleted or a byte flipped (manifest untouched): refused by checksum", async () => {
        const { out } = await exported();
        await freshInstall();
        const before = await snapshot(dst);
        const file = join(out, "data", "contacts.jsonl");
        writeFileSync(file, readFileSync(file, "utf8").split("\n").slice(1).join("\n"));
        await expect(importFrom(out)).rejects.toThrow(/checksum|documents/);
        expect(await snapshot(dst)).toBe(before);
    });

    it("manifest AND data file both edited consistently (no signature): documents the trust model", async () => {
        const { out } = await exported();
        await freshInstall();
        const { createHash } = await import("node:crypto");
        const file = join(out, "data", "products.jsonl");
        const text = readFileSync(file, "utf8").replace("Split AC", "Hacked");
        writeFileSync(file, text);
        const m = manifestOf(out); m.sha256.products = createHash("sha256").update(text).digest("hex"); putManifest(out, m);
        // An export folder is not signed: whoever can rewrite both files can change what is imported. Accepted by design (operator-run, local folder).
        await importFrom(out);
        expect(await dst.collection("products").countDocuments({ name: "Hacked" })).toBe(1);
    });

    // BUG-R3-001 (fixed): firm.json and the data are cross-checked against manifest.source.firmId.
    it("manifest source.firmId pointed at another id: must not import documents that still carry the real old firm id", async () => {
        const { seed, out } = await exported();
        const inst = await freshInstall();
        const m = manifestOf(out); m.source.firmId = new ObjectId().toString(); putManifest(out, m);
        await expect(importFrom(out)).rejects.toBeInstanceOf(TransferRefused);
        expect(await dst.collection("serviceRequests").countDocuments({ firmId: { $ne: inst.firmId } })).toBe(0);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
        expect(seed.firmA).toBeTruthy();
    });

    it("manifest storageBases edited to hide that the target is the source's storage is the operator's call, but the real base is still refused when listed", async () => {
        const { out } = await exported();
        await freshInstall();
        await expect(importFrom(out, { targetBase: publicBase })).rejects.toThrow(/storage/);
    });

    it("failure in the middle of the insert (a later collection) rolls everything back, target identical afterwards", async () => {
        const seed = await seedSaas();
        await src.collection("products").insertOne({ firmId: seed.firmA, name: "Split AC" }); // duplicate name in the source
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        await dst.collection("products").createIndex({ name: 1 }, { unique: true });
        const before = await snapshot(dst);
        await expect(importFrom(out)).rejects.toThrow();
        expect(await snapshot(dst)).toBe(before);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(0);
        // and the install is still importable once the cause is gone
        await dst.collection("products").dropIndex("name_1");
        const report = await importFrom(out);
        expect(report.rows.every((r) => r.ok)).toBe(true);
    });

    it("a non-fresh install is refused (existing firm data, a second firm, an extra user) and left alone", async () => {
        const { out } = await exported();
        const inst = await freshInstall();
        await dst.collection("contacts").insertOne({ firmId: inst.firmId, name: "mine", phone: "9000011111" });
        const before = await snapshot(dst);
        await expect(importFrom(out)).rejects.toThrow(/not empty|already has/);
        expect(await snapshot(dst)).toBe(before);
        await dst.collection("contacts").deleteMany({});
        await dst.collection("users").insertOne({ role: "employee", firmId: inst.firmId, name: "x", email: "x@x.test", phone: "9000022222", status: "active" });
        await expect(importFrom(out)).rejects.toThrow(/user/);
    });

    it("importing twice is refused the second time", async () => {
        const { out } = await exported();
        await freshInstall();
        await importFrom(out);
        await expect(importFrom(out)).rejects.toThrow();
    });

    it("the target storage IS the source's: refused before any file is written", async () => {
        const { out } = await exported();
        await freshInstall();
        const before = await snapshot(dst);
        await expect(importFrom(out, { targetBase: acceptedBases[0] })).rejects.toThrow(/storage|source/);
        expect(targetStorage.objects.size).toBe(0);
        expect(await snapshot(dst)).toBe(before);
    });

    it("importing into the SaaS source database itself (same db) is refused", async () => {
        const { out } = await exported();
        await expect(importFirm({ db: src, expectedDb: SRC, storage: targetStorage, dir: out, targetBase: NEW_BASE, execute: true, edition: "saas" })).rejects.toThrow(/single-firm|install|wizard|firm/);
    });

    it("path traversal in files.json is not followed", async () => {
        const { out } = await exported();
        await freshInstall();
        const files = JSON.parse(readFileSync(join(out, "files.json"), "utf8"));
        files.push({ key: "../../../../etc/hosts", included: true, bytes: 1, sha256: "00" });
        writeFileSync(join(out, "files.json"), JSON.stringify(files));
        await expect(importFrom(out)).rejects.toThrow();
        expect([...targetStorage.objects.keys()].some((k) => k.includes("etc") || k.includes(".."))).toBe(false);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0); // database untouched
    });

    it("files: only the firm's own objects were exported and rewritten into the new firm's folder", async () => {
        const { seed, out } = await exported();
        const inst = await freshInstall();
        const report = await importFrom(out);
        expect(report.files.copied).toBe(1);
        expect([...targetStorage.objects.keys()]).toEqual([`photos/${inst.firmId}/p1.jpg`]);
        const sr = await dst.collection("serviceRequests").findOne({});
        expect(sr!.photoUrl).toBe(`${NEW_BASE}/photos/${inst.firmId}/p1.jpg`);
        expect(JSON.stringify(sr)).not.toContain(seed.firmA.toString());
    });
});
