// T-212: SaaS -> lifetime export and import (docs/ARCHITECTURE.md P2.14, PRD US-019). Two throwaway local databases stand in for
// SaaS and the new install; storage is in memory on both sides. Never touches production.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, existsSync, statSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseArgs as parseExportArgs } from "@/scripts/lic/export-firm";
import { parseArgs as parseImportArgs } from "@/scripts/lic/import-firm";
import { exportFirm, importFirm, leftNothingBehind, ObjectMissing, parseFirmId, readOnlyDb, targetKey, TransferRefused, UNDO_QUIET_MS, undoImport, type TargetStorage } from "@/lib/services/firmTransfer.service";
import { getStorageConfig } from "@/lib/storage/config";

const URI = process.env.WS_TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27019/?replicaSet=rs0";
const SRC = "ft_src_test";
const DST = "ft_dst_test";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(URI) || URI.includes(":27018")) throw new Error("Refusing to run: needs the local test replica set (never port 27018).");

class MemoryStorage implements TargetStorage {
    objects = new Map<string, Buffer>();
    writes: string[] = [];
    failWrites = false;
    removed: string[] = [];
    async remove(name: string) {
        this.objects.delete(name);
        this.removed.push(name);
    }
    async stat(name: string) {
        const body = this.objects.get(name);
        if (!body) throw new ObjectMissing(name);
        return { size: body.length, contentType: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg" };
    }
    async read(name: string) {
        const body = this.objects.get(name);
        if (!body) throw new ObjectMissing(name);
        return Readable.from([body]);
    }
    async write(name: string, body: Readable) {
        if (this.failWrites) throw new Error("storage down");
        const chunks: Buffer[] = [];
        for await (const chunk of body) chunks.push(Buffer.from(chunk));
        this.objects.set(name, Buffer.concat(chunks));
        this.writes.push(name);
    }
}

let client: MongoClient;
let src: Db;
let dst: Db;
const sourceStorage = new MemoryStorage();
let targetStorage = new MemoryStorage();
const { acceptedBases, publicBase } = getStorageConfig(); // SaaS edition in tests: the source bases
const NEW_BASE = "https://files.lifetime.test/smart-care";
const dirs: string[] = [];
const tmp = () => {
    const dir = mkdtempSync(join(tmpdir(), "ft-"));
    dirs.push(dir);
    return dir;
};

interface World {
    firm: ObjectId;
    other: ObjectId;
    staff: ObjectId;
    customer: ObjectId;
    customerB: ObjectId;
    photoUrl: string;
    slipUrl: string;
}

async function seedSaas(): Promise<World> {
    const firm = new ObjectId();
    const other = new ObjectId();
    const fid = firm.toString();
    await src.collection("firms").insertMany([
        { _id: firm, name: "Acme Cooling", type: "distributor", apiSecret: "s3cret", subscriptionTier: "advanced", entitlements: { v: 1 }, address: "12 Road", logoUrl: `${publicBase}/logos/${fid}/logo.png`, serialAnchorMode: "on" },
        { _id: other, name: "Other Firm", type: "distributor" },
    ]);
    const staff = new ObjectId();
    const customer = new ObjectId();
    const customerB = new ObjectId();
    const hash = await bcrypt.hash("staff-password", 4);
    await src.collection("users").insertMany([
        { _id: staff, firmId: firm, role: "firmAdmin", name: "Admin", email: "admin@acme.test", phone: "9811111111", status: "active", password: hash, fcmToken: "device", resetToken: "abc", pendingOtp: "1234" },
        { _id: new ObjectId(), firmId: firm, role: "employee", name: "Emp", email: "emp@acme.test", phone: "9811111112", status: "active", password: hash },
        { _id: new ObjectId(), firmId: firm, role: "service-center", name: "SC", email: "sc@x.test", phone: "9822222222", status: "active", password: hash },
        { _id: new ObjectId(), firmId: other, role: "firmAdmin", name: "Other Admin", email: "oa@other.test", phone: "9833333333", status: "active", password: hash },
        { _id: customer, firmId: null, role: "customer", name: "Cust", email: "c@x.test", phone: "+91 98000 00001", status: "active", password: hash, address: "1 Home Lane", area: "North", pincode: "110001", fcmToken: "dev", createdAt: new Date("2025-05-05T00:00:00Z") },
        { _id: customerB, firmId: null, role: "customer", name: "Cust B", email: "cb@x.test", phone: "9800000007", status: "active", password: hash },
        { _id: new ObjectId(), firmId: null, role: "customer", name: "Stranger", email: "s@x.test", phone: "9800000099", status: "active", password: hash },
        { _id: new ObjectId(), firmId: null, role: "customer", name: "Phone only", email: "p@x.test", phone: "9800000001", status: "active", password: hash },
        { _id: new ObjectId(), firmId: null, role: "masterAdmin", name: "Master", email: "m@x.test", phone: "9855555555", status: "active", password: hash },
    ]);
    const repairContact = new ObjectId();
    const noAccountContact = new ObjectId();
    const otherContact = new ObjectId();
    await src.collection("users").insertMany([
        { _id: new ObjectId(), firmId: null, role: "customer", name: "Repair Cust", email: "r@x.test", phone: "+91 98000 00005", status: "active", password: hash, address: "9 Repair Rd" },
        { _id: new ObjectId(), firmId: null, role: "customer", name: "Other's Repair", email: "o@x.test", phone: "9800000008", status: "active", password: hash },
    ]);
    await src.collection("contacts").insertMany([
        { firmId: firm, name: "Customer contact", phone: "9800000001" }, // contact only: no repair, so its account (p@x.test) does not move
        { firmId: firm, name: "Second", phone: "9800000002" },
        { _id: repairContact, firmId: firm, name: "Repair contact", phone: "09800000005" },
        { _id: noAccountContact, firmId: firm, name: "No account", phone: "9800000006" },
        { _id: otherContact, firmId: other, name: "Other repair contact", phone: "9800000008" },
        { firmId: other, name: "Foreign contact", phone: "9800000099" },
    ]);
    await src.collection("preServiceRequests").insertMany([
        { firmId: firm, customerUserId: customer, code: "PRE-1" },
        { firmId: other, customerUserId: new ObjectId(), code: "PRE-OTHER" },
    ]);
    const photoKey = `photos/${fid}/p1.jpg`;
    const slipKey = "slips/RMA-1.pdf";
    sourceStorage.objects.set(photoKey, Buffer.from("photo-bytes"));
    sourceStorage.objects.set(slipKey, Buffer.from("slip-bytes"));
    sourceStorage.objects.set("slips/RMA-OTHER.pdf", Buffer.from("not ours"));
    const photoUrl = `${publicBase}/${photoKey}`;
    const slipUrl = `${acceptedBases[acceptedBases.length - 1]}/${slipKey}`;
    await src.collection("serviceRequests").insertMany([
        { firmId: firm, rmaNumber: "RMA-1", photoUrl, slipUrl, details: { gallery: [photoUrl, `${publicBase}/photos/${fid}/gone.jpg`] }, pendingOtp: { code: "1" }, cost: 10.5, createdAt: new Date("2026-01-02T03:04:05Z"), refFirm: firm, createdByUserId: customerB, contactId: noAccountContact },
        { firmId: firm, rmaNumber: "RMA-2", foreign: `${publicBase}/slips/RMA-OTHER.pdf`, contactId: repairContact },
        { firmId: other, rmaNumber: "OTHER-1", contactId: otherContact },
    ]);
    await src.collection("products").insertOne({ firmId: firm, name: "Split AC" });
    await src.collection("notifications").insertMany([{ firmId: firm, text: "n1" }, { firmId: firm, text: "n2" }]);
    await src.collection("counters").insertMany([
        { _id: `on-site:${fid}:2026` as never, sequenceValue: 7 },
        { _id: `on-site:${other.toString()}:2026` as never, sequenceValue: 99 },
    ]);
    return { firm, other, staff, customer, customerB, photoUrl, slipUrl };
}

/** The new install after wizard steps 1-4: the firm, the owner, and the install state pointing at them. */
async function seedInstall(db: Db = dst): Promise<ObjectId> {
    const firm = new ObjectId();
    await db.collection("firms").insertOne({ _id: firm, name: "Acme Cooling (wizard)", type: "distributor", email: "wizard@acme.test", enableWhatsApp: true });
    await db.collection("users").insertOne({ _id: new ObjectId(), role: "owner", name: "Owner", email: "owner@acme.test", phone: "9000000000", status: "active", password: "owner-hash", firmId: firm });
    await db.collection("installState").insertOne({ _id: "install" as never, setup: { firmId: firm } });
    return firm;
}

const exportTo = async (world: World, outDir: string | null) => exportFirm({ db: src, storage: sourceStorage, firmId: world.firm.toString(), outDir, storageBases: acceptedBases });
const importFrom = (dir: string, extra: Partial<Parameters<typeof importFirm>[0]> = {}) =>
    importFirm({ db: dst, expectedDb: DST, storage: targetStorage, dir, targetBase: NEW_BASE, execute: true, edition: "single-firm", ...extra });
const snapshot = async (db: Db) => JSON.stringify(await Promise.all((await db.listCollections().toArray()).map(async (c) => [c.name, await db.collection(c.name).find({}).sort({ _id: 1 }).toArray()])));

beforeAll(async () => {
    client = await MongoClient.connect(URI);
    src = client.db(SRC);
    dst = client.db(DST);
});

beforeEach(async () => {
    await src.dropDatabase();
    await dst.dropDatabase();
    sourceStorage.objects.clear();
    targetStorage = new MemoryStorage();
});

afterAll(async () => {
    await src.dropDatabase();
    await dst.dropDatabase();
    await client.close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("export", () => {
    it("writes the manifest with counts, carries staff with hashes, customers without passwords, and leaves the rest out", async () => {
        const world = await seedSaas();
        const dir = tmp();
        const { manifest, files } = await exportTo(world, dir);

        expect(manifest.collections).toMatchObject({ users: 2, customers: 3, contacts: 4, serviceRequests: 2, products: 1, counters: 1 });
        expect(manifest.collections).not.toHaveProperty("notifications");
        expect(manifest.skipped).toEqual({ notifications: 2, accountsByRole: { "service-center": 1 } });
        expect(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"))).toEqual(manifest);

        const users = readFileSync(join(dir, "data/users.jsonl"), "utf8");
        expect(users).toContain("$2"); // bcrypt hash kept for staff
        expect(users).not.toMatch(/fcmToken|resetToken|pendingOtp|sc@x\.test|oa@other\.test|m@x\.test/);
        const customers = readFileSync(join(dir, "data/customers.jsonl"), "utf8");
        expect(customers).toContain("c@x.test");
        expect(customers).toContain("cb@x.test"); // referenced by createdByUserId
        expect(customers).not.toMatch(/password|address|area|pincode|fcmToken|1 Home Lane/);
        expect(customers).not.toContain("s@x.test"); // not referenced by this firm
        expect(customers).not.toContain("p@x.test"); // same phone as a contact, but no repair and no reference: contact only
        expect(customers).toContain("r@x.test"); // the firm has a repair (RMA-2) for this phone, spelled differently in the contact
        expect(customers).not.toContain("o@x.test"); // another firm's repair for that phone
        expect(manifest.customers).toEqual({ moved: 3, byReference: 2, byRepairPhone: 1, repairPhonesWithoutAccount: 1 });
        const requests = readFileSync(join(dir, "data/serviceRequests.jsonl"), "utf8");
        expect(requests).not.toContain("pendingOtp");
        expect(requests).not.toContain("OTHER-1");
        expect(readFileSync(join(dir, "firm.json"), "utf8")).not.toContain("s3cret");
        expect(readFileSync(join(dir, "data/counters.jsonl"), "utf8")).not.toContain(world.other.toString());

        expect(statSync(dir).mode & 0o777).toBe(0o700);
        expect(statSync(join(dir, "data")).mode & 0o777).toBe(0o700);
        for (const file of ["manifest.json", "firm.json", "files.json", "data/users.jsonl", `files/photos/${world.firm}/p1.jpg`]) expect(statSync(join(dir, file)).mode & 0o777, file).toBe(0o600);
        expect(manifest.sha256["firm.json"]).toBeTruthy();
        expect(manifest.sha256["files.json"]).toBeTruthy();

        const byKey = new Map(files.map((f) => [f.key, f]));
        expect(byKey.get(`photos/${world.firm}/p1.jpg`)).toMatchObject({ included: true });
        expect(byKey.get("slips/RMA-1.pdf")).toMatchObject({ included: true, legacy: true });
        expect(byKey.get("slips/RMA-OTHER.pdf")?.included).toBe(false);
        expect(byKey.get(`photos/${world.firm}/gone.jpg`)).toMatchObject({ included: false, reason: "file not found in storage" });
        expect(readFileSync(join(dir, "files", `photos/${world.firm}/p1.jpg`), "utf8")).toBe("photo-bytes");
        expect(existsSync(join(dir, "files/slips/RMA-OTHER.pdf"))).toBe(false);
    });

    it("is read-only: the database cannot be written through it, and a dry run leaves both sides and the disk untouched", async () => {
        const world = await seedSaas();
        const guarded = readOnlyDb(src);
        await expect(Promise.resolve().then(() => guarded.collection("users").insertOne({ x: 1 }))).rejects.toThrow(/Read-only/);
        expect(() => guarded.collection("users").deleteMany({})).toThrow(/Read-only/);
        expect(() => guarded.collection("users").updateOne({}, { $set: { a: 1 } })).toThrow(/Read-only/);
        expect(() => guarded.dropDatabase()).toThrow(/Read-only/);
        expect(() => guarded.command({ ping: 1 })).toThrow(/Read-only/);

        const before = await snapshot(src);
        const stored = new Map(sourceStorage.objects);
        const dry = await exportTo(world, null);
        const real = await exportTo(world, tmp());
        expect(await snapshot(src)).toBe(before);
        expect(sourceStorage.objects).toEqual(stored);
        expect(dry.manifest.collections).toEqual(real.manifest.collections);
        const { "files.json": dryFiles, ...dryData } = dry.manifest.sha256; // a dry run copies no files, so the file list differs in size and checksum only
        const { "files.json": realFiles, ...realData } = real.manifest.sha256;
        expect(dryData).toEqual(realData);
        expect([dryFiles, realFiles].every(Boolean)).toBe(true);
    });

    it("refuses an unknown firm, a service-center organisation and a bad id", async () => {
        const world = await seedSaas();
        const sc = new ObjectId();
        await src.collection("firms").insertOne({ _id: sc, type: "service-center", name: "SC org" });
        await expect(exportFirm({ db: src, storage: sourceStorage, firmId: new ObjectId().toString(), outDir: null, storageBases: acceptedBases })).rejects.toThrow(/no firm/);
        await expect(exportFirm({ db: src, storage: sourceStorage, firmId: sc.toString(), outDir: null, storageBases: acceptedBases })).rejects.toThrow(/service-center/);
        await expect(exportFirm({ db: src, storage: sourceStorage, firmId: "nope", outDir: null, storageBases: acceptedBases })).rejects.toThrow(/firm id/);
        expect(world.firm).toBeTruthy();
    });

    it("stops (rather than silently dropping files) when storage fails with something other than not-found", async () => {
        const world = await seedSaas();
        const broken = { stat: async () => { throw new Error("storage outage"); }, read: async () => Readable.from([]) };
        await expect(exportFirm({ db: src, storage: broken, firmId: world.firm.toString(), outDir: null, storageBases: acceptedBases })).rejects.toThrow("storage outage");
    });
});

describe("import", () => {
    async function exported() {
        const world = await seedSaas();
        const dir = tmp();
        const { manifest } = await exportTo(world, dir);
        return { world, dir, manifest };
    }

    it("per-collection counts equal the manifest, ids are kept and the firm id is mapped onto the wizard firm", async () => {
        const { world, dir, manifest } = await exported();
        const newFirm = await seedInstall();
        const report = await importFrom(dir);

        expect(report.executed).toBe(true);
        expect(report.targetFirmId).toBe(newFirm.toString());
        for (const row of report.rows) expect(row, row.collection).toMatchObject({ manifest: manifest.collections[row.collection], imported: manifest.collections[row.collection], found: manifest.collections[row.collection], ok: true });
        expect(await dst.collection("serviceRequests").countDocuments({ firmId: newFirm })).toBe(2);
        expect(await dst.collection("firms").countDocuments({})).toBe(1);
        expect(await dst.collection("users").findOne({ _id: world.staff })).toMatchObject({ firmId: newFirm, role: "firmAdmin" });
        const request = await dst.collection("serviceRequests").findOne({ rmaNumber: "RMA-1" });
        expect(request?.refFirm).toEqual(newFirm); // a nested reference to the old firm id follows the mapping
        expect(request?.createdAt).toEqual(new Date("2026-01-02T03:04:05Z"));
        expect(request?.cost).toBe(10.5);
        expect(await dst.collection("counters").findOne({ _id: `on-site:${newFirm}:2026` as never })).toMatchObject({ sequenceValue: 7 });
        expect(await dst.collection("counters").countDocuments({})).toBe(1);
        expect(await dst.collection("firmImports").find({}).toArray()).toMatchObject([{ status: "done", targetFirmId: newFirm }]);
        expect(await dst.collection("firmImportLog").countDocuments({})).toBe(0);
    });

    it("keeps staff passwords working, gives customers no password, and does not copy service-center accounts or notifications", async () => {
        const { world, dir } = await exported();
        await seedInstall();
        await importFrom(dir);
        const staff = await dst.collection("users").findOne({ _id: world.staff });
        expect(await bcrypt.compare("staff-password", staff!.password)).toBe(true);
        const customer = await dst.collection("users").findOne({ _id: world.customer });
        expect(customer).toMatchObject({ role: "customer", firmId: null, name: "Cust", phone: "+91 98000 00001", email: "c@x.test", status: "active" });
        expect(Object.keys(customer!).sort()).toEqual(["_id", "createdAt", "email", "firmId", "name", "phone", "role", "status"]);
        expect(await dst.collection("users").countDocuments({ email: { $in: ["s@x.test", "p@x.test"] } })).toBe(0);
        expect(await dst.collection("users").countDocuments({ role: "service-center" })).toBe(0);
        expect(await dst.collection("users").countDocuments({ role: "masterAdmin" })).toBe(0);
        expect(await dst.collection("users").countDocuments({ email: "oa@other.test" })).toBe(0);
        expect(await dst.collection("notifications").countDocuments({})).toBe(0);
        expect((await dst.collection("users").findOne({ role: "owner" }))?.password).toBe("owner-hash"); // wizard owner untouched
    });

    it("copies the files to the new firm's folder and rewrites storage links to the install's own storage", async () => {
        const { world, dir } = await exported();
        const newFirm = await seedInstall();
        const report = await importFrom(dir);
        const photoKey = `photos/${newFirm}/p1.jpg`;
        const slipKey = `slips/${newFirm}/RMA-1.pdf`;
        expect(targetStorage.objects.get(photoKey)?.toString()).toBe("photo-bytes");
        expect(targetStorage.objects.get(slipKey)?.toString()).toBe("slip-bytes");
        expect(targetStorage.objects.has("slips/RMA-OTHER.pdf")).toBe(false);
        expect(targetStorage.writes.every((name) => name.includes(newFirm.toString()))).toBe(true);
        const request = await dst.collection("serviceRequests").findOne({ rmaNumber: "RMA-1" });
        expect(request).toMatchObject({ photoUrl: `${NEW_BASE}/${photoKey}`, slipUrl: `${NEW_BASE}/${slipKey}` });
        expect(request?.details.gallery[0]).toBe(`${NEW_BASE}/${photoKey}`);
        expect(request?.details.gallery[1]).toContain(publicBase); // file that was not in storage: left as it was, and counted
        expect(report.urls).toEqual({ rewritten: 3, leftAsIs: 3 });
        expect(await dst.collection("firms").findOne({ _id: newFirm })).toMatchObject({ logoUrl: expect.stringContaining("logo.png") });
        expect(world.photoUrl).toContain(publicBase);
    });

    it("fills the wizard firm with the exported profile without overriding it or carrying SaaS plan fields and secrets", async () => {
        const { dir } = await exported();
        const newFirm = await seedInstall();
        await importFrom(dir);
        const firm = await dst.collection("firms").findOne({ _id: newFirm });
        expect(firm).toMatchObject({ name: "Acme Cooling (wizard)", email: "wizard@acme.test", enableWhatsApp: true, address: "12 Road", serialAnchorMode: "on" });
        expect(firm).not.toHaveProperty("apiSecret");
        expect(firm).not.toHaveProperty("subscriptionTier");
        expect(firm).not.toHaveProperty("entitlements");
    });

    it("dry run writes nothing, to the database or to storage", async () => {
        const { dir } = await exported();
        await seedInstall();
        const before = await snapshot(dst);
        const report = await importFrom(dir, { execute: false });
        expect(report.executed).toBe(false);
        expect(report.rows.every((row) => row.ok && row.imported === row.manifest)).toBe(true);
        expect(await snapshot(dst)).toBe(before);
        expect(targetStorage.writes).toEqual([]);
    });

    it("refuses a non-single-firm install, and --force does not lift that", async () => {
        const { dir } = await exported();
        await seedInstall();
        await expect(importFrom(dir, { edition: "saas" })).rejects.toThrow(/not a single-firm install/);
        await expect(importFrom(dir, { edition: "saas", force: true })).rejects.toThrow(/not a single-firm install/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
    });

    it("has no fallback to the oldest firm: without the wizard's install state nothing is imported", async () => {
        const { dir } = await exported();
        await seedInstall();
        await dst.collection("installState").deleteMany({});
        await expect(importFrom(dir, { force: true })).rejects.toThrow(/no firm yet/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
    });

    it("refuses an install that already holds data, and does not change it", async () => {
        const { dir } = await exported();
        const newFirm = await seedInstall();
        await dst.collection("products").insertOne({ firmId: newFirm, name: "Existing" });
        await expect(importFrom(dir)).rejects.toThrow(/already has data in "products"/);
        await expect(importFrom(dir)).rejects.toBeInstanceOf(TransferRefused);
        expect(await dst.collection("products").countDocuments({})).toBe(1);
        expect(await dst.collection("users").countDocuments({})).toBe(1);
        expect(targetStorage.writes).toEqual([]);

        await dst.collection("products").deleteMany({});
        await dst.collection("users").insertOne({ role: "employee", name: "Already", firmId: newFirm, email: "x@y.test", phone: "9777777777" });
        await expect(importFrom(dir)).rejects.toThrow(/besides the owner/);
        await importFrom(dir, { force: true }).then(
            (report) => expect(report.executed).toBe(true),
        );
    });

    it("refuses a second import into the same install", async () => {
        const { dir } = await exported();
        await seedInstall();
        await importFrom(dir);
        await expect(importFrom(dir)).rejects.toThrow(/not empty|already has/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(2);
    });

    it("refuses when the connection is not the database the operator named, or before the wizard created the firm", async () => {
        const { dir } = await exported();
        await seedInstall();
        await expect(importFrom(dir, { expectedDb: "something_else_test" })).rejects.toThrow(/not the target "something_else_test"/);
        await dst.dropDatabase();
        await expect(importFrom(dir)).rejects.toThrow(/no firm yet/);
    });

    it("never writes into the storage the export came from", async () => {
        const { dir } = await exported();
        await seedInstall();
        await expect(importFrom(dir, { targetBase: publicBase, force: true })).rejects.toThrow(/the one the export came from/);
        expect(targetStorage.writes).toEqual([]);
    });

    it("refuses an edited export (checksum) before writing anything", async () => {
        const { dir } = await exported();
        await seedInstall();
        const file = join(dir, "data/products.jsonl");
        writeFileSync(file, readFileSync(file, "utf8").replace("Split AC", "Split AX"));
        await expect(importFrom(dir)).rejects.toThrow(/products\.jsonl does not match the manifest checksum/);
        expect(await dst.collection("products").countDocuments({})).toBe(0);
        expect(targetStorage.writes).toEqual([]);
    });

    it("refuses a damaged file before the database is touched, and an unfinished export", async () => {
        const { world, dir } = await exported();
        await seedInstall();
        writeFileSync(join(dir, "files", `photos/${world.firm}/p1.jpg`), "tampered");
        await expect(importFrom(dir)).rejects.toThrow(/does not match its checksum/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
        await expect(importFrom(tmp())).rejects.toThrow(/no readable manifest/);
    });

    it("refuses accounts that share an email or phone with the owner", async () => {
        const { dir } = await exported();
        const newFirm = await seedInstall();
        await dst.collection("users").updateOne({ role: "owner" }, { $set: { email: "ADMIN@acme.test", firmId: newFirm } });
        await expect(importFrom(dir)).rejects.toThrow(/same email as an account already on this install/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
    });

    it("undoes its own inserts when a collection fails, and leaves the wizard's data alone", async () => {
        const { dir } = await exported();
        const newFirm = await seedInstall();
        await dst.collection("contacts").createIndex({ phone: 1 }, { unique: true });
        await dst.collection("contacts").createIndex({ name: 1 }, { unique: true });
        const duplicateDir = tmp();
        const src2 = readFileSync(join(dir, "data/contacts.jsonl"), "utf8").split("\n").filter(Boolean);
        expect(src2.length).toBe(4);
        // two contacts with one phone: the second insert of the batch fails after users and others were already written
        await src.collection("contacts").updateOne({ name: "Second", firmId: (await src.collection("firms").findOne({ name: "Acme Cooling" }))!._id }, { $set: { phone: "9800000001" } });
        const world2 = { firm: (await src.collection("firms").findOne({ name: "Acme Cooling" }))!._id } as World;
        await exportTo(world2, duplicateDir);
        await expect(importFrom(duplicateDir)).rejects.toThrow();
        expect(await dst.collection("users").countDocuments({})).toBe(1);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
        expect(await dst.collection("counters").countDocuments({})).toBe(0);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(0);
        expect(await dst.collection("firmImportLog").countDocuments({})).toBe(0);
        const firm = await dst.collection("firms").findOne({ _id: newFirm });
        expect(firm).not.toHaveProperty("address");
    });

    /** The data of the install, without the import's own bookkeeping collections. */
    const dataOnly = async () => {
        const all = await Promise.all((await dst.listCollections().toArray()).filter((c) => !c.name.startsWith("firmImport")).map(async (c) => [c.name, await dst.collection(c.name).find({}).sort({ _id: 1 }).toArray()] as const));
        return JSON.stringify(all.filter(([, docs]) => docs.length > 0)); // a collection the failed run created stays, empty
    };

    it("keeps the original error when the rollback also fails, shows a running record, and --undo removes exactly what was written", async () => {
        await exported();
        await seedInstall();
        await dst.collection("products").createIndex({ name: 1 }, { unique: true });
        await src.collection("products").insertOne({ firmId: (await src.collection("firms").findOne({ name: "Acme Cooling" }))!._id, name: "Split AC" }); // duplicate in the source
        const duplicateDir = tmp();
        await exportFirm({ db: src, storage: sourceStorage, firmId: (await src.collection("firms").findOne({ name: "Acme Cooling" }))!._id.toString(), outDir: duplicateDir, storageBases: acceptedBases });
        const before = await dataOnly();
        let breakRollback = true;
        const flaky = new Proxy(dst, {
            get(target, prop) {
                if (prop !== "collection") return Reflect.get(target, prop, target);
                return (name: string) => {
                    const collection = target.collection(name);
                    return name === "users" ? new Proxy(collection, { get: (c, p) => (p === "deleteMany" && breakRollback ? async () => { throw new Error("database went away"); } : Reflect.get(c, p, c).bind?.(c) ?? Reflect.get(c, p, c)) }) : collection;
                };
            },
        });
        const failure = await importFirm({ db: flaky as Db, expectedDb: DST, storage: targetStorage, dir: duplicateDir, targetBase: NEW_BASE, execute: true, edition: "single-firm" }).catch((error: Error) => error);
        expect(failure).toBeInstanceOf(Error);
        expect((failure as Error).message).toMatch(/E11000|duplicate key/); // the original cause
        expect((failure as Error).message).toMatch(/database went away/);
        expect((failure as Error).message).toMatch(/rollback did not finish[\s\S]*--undo [a-f0-9]{24}/);
        const [record] = await dst.collection("firmImports").find({}).toArray();
        expect(record).toMatchObject({ status: "running" });
        expect(await dst.collection("users").countDocuments({})).toBeGreaterThan(1); // what the failed run wrote is still there

        // another import is refused while it is unfinished, and the message names the undo
        await expect(importFrom(duplicateDir)).rejects.toThrow(/did not finish[\s\S]*--undo/);
        // a dry-run undo reports and removes nothing
        const dry = await undoImport({ forceUndo: true, db: dst, expectedDb: DST, storage: targetStorage, importId: record._id.toString(), execute: false });
        expect(dry).toMatchObject({ executed: false });
        expect(dry.documents).toBeGreaterThan(0);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(1);
        // wrong database name refused
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: "other_test", storage: targetStorage, importId: record._id.toString(), execute: true })).rejects.toThrow(/not the target/);

        breakRollback = false;
        const done = await undoImport({ forceUndo: true, db: dst, expectedDb: DST, storage: targetStorage, importId: record._id.toString(), execute: true });
        expect(done).toMatchObject({ executed: true, files: dry.files });
        expect(done.documents).toBeGreaterThan(0);
        expect(done.documents).toBeLessThanOrEqual(dry.documents); // the batch that failed was logged before it was written, so it may be only partly there
        expect(await dataOnly()).toBe(before);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(0);
        expect(await dst.collection("firmImportLog").countDocuments({})).toBe(0);
        expect(targetStorage.removed.length).toBeGreaterThanOrEqual(dry.files); // the failed rollback had already removed them once
        expect(targetStorage.objects.size).toBe(0);
    });

    it("--undo refuses a finished import and an unknown id", async () => {
        const { dir } = await exported();
        await seedInstall();
        const report = await importFrom(dir);
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: DST, storage: targetStorage, importId: report.importId!, execute: true })).rejects.toThrow(/finished/);
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: DST, storage: targetStorage, importId: new ObjectId().toString(), execute: true })).rejects.toThrow(/no import/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(2);
    });

    it("refuses an import that exceeds the installed license limits, with a clear message", async () => {
        const { dir } = await exported();
        await seedInstall();
        await expect(importFrom(dir, { limits: { employees: 0, products: 5 } })).rejects.toThrow(/license allows 0 employees but the export has 1/);
        await expect(importFrom(dir, { limits: { products: 0 } })).rejects.toThrow(/license allows 0 products but the export has 1/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
        await expect(importFrom(dir, { limits: { employees: 1, engineers: null, products: 1, branches: 0 } })).resolves.toMatchObject({ executed: true });
    });

    it("refuses an edited firm.json or files.json (covered by the manifest), a firm id that does not match the data, and a file key the export may not carry", async () => {
        const { world, dir } = await exported();
        await seedInstall();
        const firmFile = join(dir, "firm.json");
        const firmText = readFileSync(firmFile, "utf8");
        writeFileSync(firmFile, firmText.replace("12 Road", "99 Road"));
        await expect(importFrom(dir)).rejects.toThrow(/firm\.json does not match the manifest checksum/);
        writeFileSync(firmFile, firmText);
        const filesFile = join(dir, "files.json");
        const filesText = readFileSync(filesFile, "utf8");
        writeFileSync(filesFile, filesText.replace("p1.jpg", "p2.jpg"));
        await expect(importFrom(dir)).rejects.toThrow(/files\.json does not match the manifest checksum/);

        // a consistent rewrite of the manifest still cannot name a foreign or traversing key
        const rows = JSON.parse(filesText);
        rows.push({ key: "photos/ffffffffffffffffffffffff/x.jpg", included: true, bytes: 1, sha256: "00" }, { key: "../x", included: true, bytes: 1, sha256: "00", legacy: true });
        const rewritten = JSON.stringify(rows);
        writeFileSync(filesFile, rewritten);
        const manifestFile = join(dir, "manifest.json");
        const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
        manifest.sha256["files.json"] = createHash("sha256").update(rewritten).digest("hex");
        writeFileSync(manifestFile, JSON.stringify(manifest));
        await expect(importFrom(dir)).rejects.toThrow(/may not carry/);

        // manifest source.firmId pointed at another id (BUG-R3-001)
        writeFileSync(filesFile, filesText);
        manifest.sha256["files.json"] = createHash("sha256").update(filesText).digest("hex");
        manifest.source.firmId = new ObjectId().toString();
        writeFileSync(manifestFile, JSON.stringify(manifest));
        await expect(importFrom(dir)).rejects.toThrow(/different firm|not the firm the manifest names/);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
        expect(world.firm).toBeTruthy();
    });

    it("also refuses data whose documents carry another firm id than the (checksummed) manifest, before inserting them", async () => {
        const { dir } = await exported();
        await seedInstall();
        const file = join(dir, "data/products.jsonl");
        const text = readFileSync(file, "utf8").replace(/"\$oid":"[a-f0-9]{24}"\}(,"name")/, `"$oid":"${new ObjectId()}"}$1`);
        writeFileSync(file, text);
        const manifestFile = join(dir, "manifest.json");
        const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
        manifest.sha256.products = createHash("sha256").update(text).digest("hex");
        writeFileSync(manifestFile, JSON.stringify(manifest));
        await expect(importFrom(dir)).rejects.toThrow(/different firm/);
        expect(await dst.collection("products").countDocuments({})).toBe(0);
    });

    it("keeps the database untouched when copying files fails", async () => {
        const { dir } = await exported();
        await seedInstall();
        targetStorage.failWrites = true;
        await expect(importFrom(dir)).rejects.toThrow("storage down");
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(0);
        expect(await dst.collection("users").countDocuments({})).toBe(1);
    });
});

describe("customer rule: a real tie, not a contact list entry", () => {
    it("moves a customer for a repair by phone, also when this firm and another both have one; never for a contact-only phone", async () => {
        const world = await seedSaas();
        // the other firm repairs for the first firm's repair phone too: still moved by this firm's own repair
        const otherContact = new ObjectId();
        await src.collection("contacts").insertOne({ _id: otherContact, firmId: world.other, name: "Other view", phone: "9800000005" });
        await src.collection("serviceRequests").insertOne({ firmId: world.other, rmaNumber: "OTHER-2", contactId: otherContact });
        // an on-site ticket is a repair record as well
        await src.collection("users").insertOne({ _id: new ObjectId(), firmId: null, role: "customer", name: "On-site Cust", email: "os@x.test", phone: "9800000010", status: "active" });
        await src.collection("onSiteRequests").insertOne({ firmId: world.firm, ticket: "OS-1", customerDetails: { name: "x", phone: "+91-98000-00010", alternatePhone: "9800000011", address: "secret street" } });
        await src.collection("users").insertOne({ _id: new ObjectId(), firmId: null, role: "customer", name: "Alt Cust", email: "alt@x.test", phone: "9800000011", status: "active" });
        const dir = tmp();
        const { manifest } = await exportTo(world, dir);
        const customers = readFileSync(join(dir, "data/customers.jsonl"), "utf8");
        for (const email of ["r@x.test", "os@x.test"]) expect(customers).toContain(email);
        for (const email of ["p@x.test", "o@x.test", "s@x.test", "alt@x.test"]) expect(customers).not.toContain(`"email":"${email}"`); // alt@: only an alternate phone of an on-site ticket
        expect(customers).not.toMatch(/9 Repair Rd|secret street|password/);
        expect(manifest.customers).toMatchObject({ moved: 4, byRepairPhone: 2 });

        // the operator-only list of qualifying records: checksummed, private, and never imported
        const qualified = JSON.parse(readFileSync(join(dir, "customers-qualified.json"), "utf8")) as { customerId: string; rule: string; collection: string; recordId: string }[];
        expect(qualified.length).toBe(4);
        expect(qualified.filter((q) => q.rule === "byRepairPhone").map((q) => q.collection).sort()).toEqual(["onSiteRequests", "serviceRequests"]);
        const viaRepair = qualified.find((q) => q.rule === "byRepairPhone" && q.collection === "serviceRequests")!;
        expect((await src.collection("serviceRequests").findOne({ _id: new ObjectId(viaRepair.recordId) }))?.rmaNumber).toBe("RMA-2");
        expect(qualified.filter((q) => q.rule === "byReference").length).toBe(2);
        expect(manifest.sha256["customers-qualified.json"]).toBe(createHash("sha256").update(readFileSync(join(dir, "customers-qualified.json"))).digest("hex"));
        expect(statSync(join(dir, "customers-qualified.json")).mode & 0o777).toBe(0o600);
        await seedInstall();
        await importFrom(dir);
        expect(JSON.stringify(await dst.listCollections().toArray())).not.toContain("qualified");
        expect(JSON.stringify(await dst.collection("users").find({}).toArray())).not.toMatch(/"rule"|byRepairPhone/);
    });

    it("a customer whose only link is another firm's repair is not moved by this firm's export", async () => {
        const world = await seedSaas();
        const { manifest } = await exportTo({ ...world, firm: world.other }, null);
        // the other firm repairs for 9800000008 and has a pre-RMA for an unknown user: only the former account exists
        expect(manifest.customers).toMatchObject({ moved: 1, byRepairPhone: 1 });
    });
});

describe("import safety: heartbeat, one import at a time, firm field restore", () => {
    const setup = async () => {
        const world = await seedSaas();
        const dir = tmp();
        await exportTo(world, dir);
        const firm = await seedInstall();
        return { dir, firm };
    };
    const stuck = async (dir: string) => {
        // an import that never finishes: its documents hang on the first insert after the firm patch point
        const hanging = new Proxy(dst, {
            get(target, prop) {
                if (prop !== "collection") return Reflect.get(target, prop, target);
                return (name: string) => {
                    const collection = target.collection(name);
                    return name === "serviceRequests" ? new Proxy(collection, { get: (c, p) => (p === "insertMany" ? () => new Promise(() => undefined) : Reflect.get(c, p, c).bind?.(c) ?? Reflect.get(c, p, c)) }) : collection;
                };
            },
        });
        void importFirm({ db: hanging as Db, expectedDb: DST, storage: targetStorage, dir, targetBase: NEW_BASE, execute: true, edition: "single-firm" }).catch(() => undefined);
        for (let i = 0; i < 200 && !(await dst.collection("firmImportLog").findOne({ collection: "serviceRequests" })); i++) await new Promise((r) => setTimeout(r, 25));
        return (await dst.collection("firmImports").findOne({ status: "running" }))!;
    };

    it("undo refuses a record with a fresh heartbeat unless forced; a stale one is undone; a second import cannot start", async () => {
        const { dir } = await setup();
        const record = await stuck(dir);
        expect(record.heartbeatAt).toBeInstanceOf(Date);
        const id = record._id.toString();
        await expect(undoImport({ db: dst, expectedDb: DST, storage: targetStorage, importId: id, execute: true })).rejects.toThrow(/may still be running/);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(1);
        // two imports cannot both start: the second is refused before it writes anything, and the first one's data is untouched
        const logged = await dst.collection("firmImportLog").countDocuments({});
        await expect(importFrom(dir)).rejects.toThrow(/Another import is running|did not finish/);
        expect(await dst.collection("firmImportLog").countDocuments({})).toBe(logged);
        expect(await dst.collection("firmImports").countDocuments({ status: "running" })).toBe(1);
        // after 2 quiet minutes it can be undone without --force-undo
        const later = new Date(Date.now() + UNDO_QUIET_MS + 1000);
        const done = await undoImport({ db: dst, expectedDb: DST, storage: targetStorage, importId: id, execute: true, now: later });
        expect(done.executed).toBe(true);
        expect(await dst.collection("users").countDocuments({})).toBe(1);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(0);
    });

    it("a concurrent second import loses cleanly at the unique index, even when the first-check is bypassed", async () => {
        const { dir } = await setup();
        await dst.collection("firmImports").createIndex({ status: 1 }, { unique: true, partialFilterExpression: { status: "running" }, name: "one_running_import" });
        await dst.collection("firmImports").insertOne({ _id: new ObjectId(), status: "running", heartbeatAt: new Date() });
        const before = await snapshot(dst);
        await expect(importFrom(dir)).rejects.toBeInstanceOf(TransferRefused);
        expect(await snapshot(dst)).toBe(before);
    });

    it("a real crash right after the firm patch: undo removes the field the import filled and keeps the one the owner edited since", async () => {
        const { dir, firm } = await setup();
        const hanging = new Proxy(dst, {
            get(target, prop) {
                if (prop !== "collection") return Reflect.get(target, prop, target);
                return (name: string) => {
                    const collection = target.collection(name);
                    // the patch is applied, then the call never answers (the process is "killed" before it is acknowledged)
                    return name === "firms" ? new Proxy(collection, { get: (c, p) => (p === "updateOne" ? async (...args: unknown[]) => { await (c.updateOne as (...a: unknown[]) => Promise<unknown>)(...args); return new Promise(() => undefined); } : Reflect.get(c, p, c).bind?.(c) ?? Reflect.get(c, p, c)) }) : collection;
                };
            },
        });
        void importFirm({ db: hanging as Db, expectedDb: DST, storage: targetStorage, dir, targetBase: NEW_BASE, execute: true, edition: "single-firm" }).catch(() => undefined);
        for (let i = 0; i < 200 && !(await dst.collection("firms").findOne({ _id: firm, serialAnchorMode: { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 25));
        const record = (await dst.collection("firmImports").findOne({ status: "running" }))!;
        expect(Object.keys(record.firmSet)).toEqual(expect.arrayContaining(["address", "serialAnchorMode"]));
        await dst.collection("firms").updateOne({ _id: firm }, { $set: { address: "Edited by the owner" } });
        await undoImport({ forceUndo: true, db: dst, expectedDb: DST, storage: targetStorage, importId: record._id.toString(), execute: true });
        const after = await dst.collection("firms").findOne({ _id: firm });
        expect(after?.address).toBe("Edited by the owner"); // changed since the import: kept
        expect(after).not.toHaveProperty("serialAnchorMode"); // untouched since the import: removed
        expect(await dst.collection("users").countDocuments({})).toBe(1);
    });

    it("undo restores a firm field only while it still holds what the import wrote", async () => {
        const { dir, firm } = await setup();
        const record = await stuck(dir);
        // the import filled address and serialAnchorMode before it stalled; the owner then edits the address
        await dst.collection("firms").updateOne({ _id: firm }, { $set: { address: "Edited by the owner", serialAnchorMode: "on" } });
        await dst.collection("firmImports").updateOne({ _id: record._id }, { $set: { firmSet: { address: "12 Road", serialAnchorMode: "on" } } });
        await undoImport({ forceUndo: true, db: dst, expectedDb: DST, storage: targetStorage, importId: record._id.toString(), execute: true });
        const after = await dst.collection("firms").findOne({ _id: firm });
        expect(after?.address).toBe("Edited by the owner");
        expect(after).not.toHaveProperty("serialAnchorMode");
    });
});

describe("unreadable export files", () => {
    it("says permission denied (not 'not a finished export') when a file cannot be read", async () => {
        const world = await seedSaas();
        const dir = tmp();
        await exportTo(world, dir);
        await seedInstall();
        const { chmodSync } = await import("node:fs");
        chmodSync(join(dir, "manifest.json"), 0o000);
        try {
            if (process.getuid?.() === 0) return; // root can read anything
            await expect(importFrom(dir)).rejects.toThrow(/Cannot read .*manifest\.json: permission denied\. The export files must be readable by the user running import/);
            chmodSync(join(dir, "manifest.json"), 0o600);
            chmodSync(join(dir, "data/products.jsonl"), 0o000);
            await expect(importFrom(dir)).rejects.toThrow(/Cannot read .*products\.jsonl: permission denied/);
        } finally {
            chmodSync(join(dir, "manifest.json"), 0o600);
            chmodSync(join(dir, "data/products.jsonl"), 0o600);
        }
    });
});

describe("exit-code classification", () => {
    it("refusals and clean rollbacks leave nothing behind; a failed rollback does not", async () => {
        const world = await seedSaas();
        const dir = tmp();
        await exportTo(world, dir);
        await seedInstall();
        const refused = await importFrom(dir, { edition: "saas" }).catch((e: unknown) => e);
        expect(leftNothingBehind(refused)).toBe(true);
        targetStorage.failWrites = true;
        const rolledBack = await importFrom(dir).catch((e: unknown) => e);
        expect(rolledBack).toBeInstanceOf(Error);
        expect(leftNothingBehind(rolledBack)).toBe(true);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(0);
        expect(leftNothingBehind(new Error("The rollback did not finish"))).toBe(false);
        const emptyManifest = tmp();
        writeFileSync(join(emptyManifest, "manifest.json"), "{}");
        await expect(importFrom(emptyManifest)).rejects.toThrow(/Unsupported export version/);
    });
});

describe("firm id", () => {
    it("must be 24 hex characters; upper case is normalised so counters and files are still found", async () => {
        expect(parseFirmId("64B000000000000000000001")).toBe("64b000000000000000000001");
        for (const bad of ["abcdefghijkl", "64b00000000000000000000", "64b0000000000000000000011", "", "zzzzzzzzzzzzzzzzzzzzzzzz"]) expect(() => parseFirmId(bad), bad).toThrow(/24 hexadecimal/);
        const world = await seedSaas();
        const { manifest, files } = await exportFirm({ db: src, storage: sourceStorage, firmId: world.firm.toString().toUpperCase(), outDir: null, storageBases: acceptedBases });
        expect(manifest.source.firmId).toBe(world.firm.toString());
        expect(manifest.collections.counters).toBe(1);
        expect(files.filter((f) => f.included).length).toBe(2);
        await expect(exportFirm({ db: src, storage: sourceStorage, firmId: "abcdefghijkl", outDir: null, storageBases: acceptedBases })).rejects.toThrow(/24 hexadecimal/);
    });
});

describe("helpers and CLI arguments", () => {
    it("maps object keys into the new firm's folder", () => {
        expect(targetKey("photos/aaa/x.jpg", "aaa", "bbb")).toBe("photos/bbb/x.jpg");
        expect(targetKey("slips/RMA-1.pdf", "aaa", "bbb")).toBe("slips/bbb/RMA-1.pdf");
    });

    it("both scripts default to a dry run and refuse contradictory or unknown options", () => {
        expect(parseExportArgs(["--firm", "a", "--db", "d", "--out", "o"]).execute).toBe(false);
        expect(parseExportArgs(["--execute"]).execute).toBe(true);
        expect(() => parseExportArgs(["--execute", "--dry-run"])).toThrow(/cannot be used together/);
        expect(() => parseExportArgs(["--wat"])).toThrow(/Unknown option/);
        expect(parseImportArgs(["--from", "x", "--db", "d"])).toMatchObject({ execute: false, force: false, yes: false });
        expect(parseImportArgs(["--execute", "--force", "--yes"])).toMatchObject({ execute: true, force: true, yes: true });
        expect(parseImportArgs(["--undo", "abc", "--over-limits"])).toMatchObject({ undo: "abc", overLimits: true });
        expect(() => parseImportArgs(["--execute", "--dry-run"])).toThrow(/cannot be used together/);
        expect(() => parseImportArgs(["--db"])).toThrow(/needs a value/);
    });
});
