// T-179: full data export (docs/ARCHITECTURE.md P2.11.6, PRD Q11, US-008). Storage is an in-memory fake; the database is the
// local test replica set.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { crc32, inflateRawSync } from "node:zlib";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({ freeBytes: null as number | null }));
vi.mock("node:fs/promises", async (importActual) => {
    const actual = await importActual<typeof import("node:fs/promises")>();
    return { ...actual, statfs: async (path: string) => (disk.freeBytes === null ? actual.statfs(path) : ({ bavail: disk.freeBytes, bsize: 1 } as never)) };
});

const store = new Map<string, Buffer>();
const removed: string[] = [];
const buckets = new Set<string>();
const policies = new Map<string, string>();
const putBuckets: string[] = [];
let failUpload = false;
const fakeClient = {
    fPutObject: async (bucket: string, name: string, path: string) => {
        putBuckets.push(bucket);
        if (failUpload) throw new Error("storage down");
        store.set(name, readFileSync(path));
    },
    putObject: async (_bucket: string, name: string, data: Buffer) => void store.set(name, data),
    getObject: async (_bucket: string, name: string) => {
        if (!store.has(name)) throw new Error("NoSuchKey");
        return Readable.from([store.get(name)!]);
    },
    statObject: async (_bucket: string, name: string) => {
        if (!store.has(name)) throw new Error("NotFound");
        return { size: store.get(name)!.length };
    },
    bucketExists: async (bucket: string) => buckets.has(bucket),
    getBucketPolicy: async (bucket: string) => {
        const policy = policies.get(bucket);
        if (!policy) throw Object.assign(new Error("none"), { code: "NoSuchBucketPolicy" });
        return policy;
    },
    makeBucket: async (bucket: string) => void buckets.add(bucket),
    removeObject: async (_bucket: string, name: string) => void (store.delete(name), removed.push(name)),
    presignedGetObject: async () => {
        throw new Error("presigned storage links must never be used");
    },
};
vi.mock("@/lib/storage/client", () => ({ getMinioClient: () => fakeClient }));

import { GET as listRoute, POST as startRoute } from "@/app/api/firm-admin/exports/route";
import { GET as getRoute } from "@/app/api/firm-admin/exports/[id]/route";
import { GET as downloadRoute } from "@/app/api/firm-admin/exports/[id]/download/route";
import { matchRoute } from "@/lib/modules/routes";
import { EXPORT_LINK_TTL_SECONDS, ExportArchive, exportBucket, resetExportBucketChecks, sweepExpiredExports, getExport, isFirmObject, listExports, openExportDownload, startExport } from "@/lib/services/dataExport.service";
import { getStorageConfig } from "@/lib/storage/config";
import { getDb, resetAll } from "../../ws/helpers";

const actor = { id: new ObjectId().toString(), name: "Owner", role: "owner" };

/** Minimal ZIP reader: central directory, then inflate each entry. Also checks every CRC, so the writer is verified too. */
function readZip(buffer: Buffer): Map<string, Buffer> {
    const files = new Map<string, Buffer>();
    const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = buffer.readUInt16LE(eocd + 10);
    let pos = buffer.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        expect(buffer.readUInt32LE(pos)).toBe(0x02014b50);
        const crc = buffer.readUInt32LE(pos + 16);
        const compressed = buffer.readUInt32LE(pos + 20);
        const size = buffer.readUInt32LE(pos + 24);
        const nameLength = buffer.readUInt16LE(pos + 28);
        const offset = buffer.readUInt32LE(pos + 42);
        const name = buffer.subarray(pos + 46, pos + 46 + nameLength).toString("utf8");
        const dataStart = offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28);
        const data = inflateRawSync(buffer.subarray(dataStart, dataStart + compressed));
        expect(data.length).toBe(size);
        expect(crc32(data)).toBe(crc);
        files.set(name, data);
        pos += 46 + nameLength;
    }
    return files;
}

const COLLECTIONS = ["users", "contacts", "companies", "products", "serviceRequests", "deletedServiceRequests", "preServiceRequests", "repairCycles", "serialPurchaseAnchors", "replacementStock", "directStockBills", "transportChallans", "service_contacts", "installations", "onSiteRequests", "onSiteBranches", "branchUnits", "branchParts", "branchTransfers", "branchStockMovements", "notifications", "transactions"];

interface Seeded {
    firmId: string;
    oid: ObjectId;
    url: string;
    marker: string;
}

async function seedFirm(name: string, marker: string): Promise<Seeded> {
    const db = await getDb();
    const { insertedId: oid } = await db.collection("firms").insertOne({ name, type: "distributor", apiSecret: `secret-${marker}` });
    const firmId = oid.toString();
    const { publicBase } = getStorageConfig();
    const objectName = `photos/${firmId}/${marker}.jpg`;
    store.set(objectName, Buffer.from(`image-of-${marker}`));
    const url = `${publicBase}/${objectName}`;
    await db.collection("users").insertMany([
        { firmId: oid, name: `Admin ${marker}`, email: `admin-${marker}@x.test`, role: "firmAdmin", password: "$2b$10$hash", fcmToken: "tok" },
        { firmId: oid, name: `Emp ${marker}`, email: `emp-${marker}@x.test`, role: "employee", password: "$2b$10$hash2" },
    ]);
    await db.collection("contacts").insertMany([1, 2, 3].map((n) => ({ firmId: oid, name: `${marker}-contact-${n}`, phone: `98${n}` })));
    await db.collection("serviceRequests").insertMany([
        { firmId: oid, rmaNumber: `${marker}-1`, customerName: `=HYPERLINK("evil")${marker}`, photoUrl: url, details: { nested: [url] } },
        { firmId: oid, rmaNumber: `${marker}-2`, customerName: "Plain" },
    ]);
    await db.collection("products").insertOne({ firmId: oid, name: `${marker}-product` });
    await db.collection("onSiteRequests").insertOne({ firmId: oid, ticket: `${marker}-T1` });
    return { firmId, oid, url, marker };
}

const waitDone = async (firmId: string) => {
    const started = await startExport(firmId, actor);
    await started.done;
    return getExport(firmId, started.id);
};

beforeEach(async () => {
    await resetAll();
    store.clear();
    removed.length = 0;
    failUpload = false;
    disk.freeBytes = 100 * 1024 ** 3; // plenty, whatever the machine has
    buckets.clear();
    policies.clear();
    resetExportBucketChecks();
    putBuckets.length = 0;
    process.env.EXPORT_MAX_PER_DAY = "1000"; // the daily limit has its own test
    process.env.STORAGE_PUBLIC_URL = "https://files.test";
    delete process.env.SMARTCARE_EDITION;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("export content", () => {
    it("manifest counts equal the database counts for every collection, and the zip is valid", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const view = (await waitDone(a.firmId)) as { status: string; counts: Record<string, number>; downloadUrl: string; bytes: number };
        expect(view.status).toBe("ready");
        const db = await getDb();
        for (const name of COLLECTIONS) expect(view.counts[name], name).toBe(await db.collection(name).countDocuments({ firmId: a.oid }));
        expect(view.counts.users).toBe(2);
        expect(view.counts.contacts).toBe(3);

        const zipName = [...store.keys()].find((k) => k.startsWith(`exports/${a.firmId}/`))!;
        const zip = readZip(store.get(zipName)!);
        expect(view.bytes).toBe(store.get(zipName)!.length);
        const manifest = JSON.parse(zip.get("manifest.json")!.toString());
        expect(manifest.collections).toEqual(view.counts);
        expect(manifest).toMatchObject({ version: 1, firmId: a.firmId, firmName: "Firm A" });
        for (const name of COLLECTIONS) expect(zip.has(`data/${name}.jsonl`)).toBe(true);
        const lines = (name: string) => zip.get(`data/${name}.jsonl`)!.toString().split("\n").filter(Boolean);
        for (const name of COLLECTIONS) expect(lines(name).length).toBe(view.counts[name]);
        expect(zip.has("csv/contacts.csv")).toBe(true);
        expect(zip.has("csv/deletedServiceRequests.csv")).toBe(false);
        expect(zip.has("firm.json") && zip.has("files.csv")).toBe(true);

        const file = join(mkdtempSync(join(tmpdir(), "export-zip-")), "export.zip");
        writeFileSync(file, store.get(zipName)!);
        const unzip = spawnSync("unzip", ["-tq", file]);
        if (!unzip.error) expect(unzip.status, `${unzip.stdout}${unzip.stderr}`).toBe(0);
    });

    it("never exports passwords, tokens or secrets, and guards CSV formulas", async () => {
        const a = await seedFirm("Firm A", "AAA");
        await waitDone(a.firmId);
        const zip = readZip(store.get([...store.keys()].find((k) => k.startsWith("exports/"))!)!);
        const all = [...zip.values()].map((b) => b.toString()).join("\n");
        expect(all).not.toContain("$2b$10$hash");
        expect(all).not.toContain("fcmToken");
        expect(all).not.toContain("secret-AAA");
        expect(zip.get("data/users.jsonl")!.toString()).toContain("admin-AAA@x.test");
        const csv = zip.get("csv/serviceRequests.csv")!.toString();
        expect(csv).toContain("'=HYPERLINK");
        expect(csv).not.toMatch(/,=HYPERLINK/);
    });

    it("stored files the data links to are included, and listed", async () => {
        const a = await seedFirm("Firm A", "AAA");
        await waitDone(a.firmId);
        const zip = readZip(store.get([...store.keys()].find((k) => k.startsWith("exports/"))!)!);
        expect(zip.get(`files/photos/${a.firmId}/AAA.jpg`)!.toString()).toBe("image-of-AAA");
        expect(zip.get("files.csv")!.toString()).toContain(`photos/${a.firmId}/AAA.jpg,12,yes,`);
    });
});

describe("tenancy: nothing of another firm is in the zip", () => {
    it("two firms, each export holds only its own rows and files, even when a record links to the other firm's file", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        const db = await getDb();
        // a customer without a firm, a service-center login of B, and a record of A that links to B's file
        await db.collection("users").insertOne({ role: "customer", firmId: null, name: "Shared customer", email: "cust@x.test" });
        const foreignObject = `photos/${b.firmId}/xfile.jpg`;
        store.set(foreignObject, Buffer.from("b-secret-content"));
        await db.collection("serviceRequests").insertOne({ firmId: a.oid, rmaNumber: "AAA-leak", photoUrl: `${getStorageConfig().publicBase}/${foreignObject}` });
        await db.collection("notifications").insertMany([{ firmId: b.oid, message: "for B only BBB" }, { firmId: null, message: "platform" }]);

        const viewA = (await waitDone(a.firmId)) as { counts: Record<string, number> };
        const viewB = (await waitDone(b.firmId)) as { counts: Record<string, number> };
        const zipOf = (firmId: string) => readZip(store.get([...store.keys()].find((k) => k.startsWith(`exports/${firmId}/`))!)!);
        const zipA = zipOf(a.firmId);
        const zipB = zipOf(b.firmId);

        const text = (zip: Map<string, Buffer>) => [...zip.entries()].map(([name, data]) => `${name}\n${data.toString()}`).join("\n");
        expect(text(zipA)).not.toContain("BBB");
        expect(text(zipA)).not.toContain("b-secret-content");
        expect(text(zipA)).not.toContain("Shared customer");
        expect(text(zipA)).not.toContain("platform");
        expect(text(zipB)).not.toContain("AAA");
        expect(text(zipB)).not.toContain(a.firmId);
        expect([...zipA.keys()].some((k) => k.startsWith("files/") && k.includes(b.firmId))).toBe(false);
        expect(viewA.counts.serviceRequests).toBe(3);
        expect(viewB.counts.serviceRequests).toBe(2);
        expect(viewA.counts.notifications).toBe(0);
        expect(viewB.counts.notifications).toBe(1);
        // the cross-linked file is only listed, with the reason
        expect(zipA.get("files.csv")!.toString()).toMatch(/xfile\.jpg,,no,not stored under this firm/);
    });

    it("isFirmObject accepts only <folder>/<firmId>/<file>", () => {
        expect(isFirmObject("photos/F1/a.jpg", "F1")).toBe(true);
        expect(isFirmObject("photos/F2/a.jpg", "F1")).toBe(false);
        expect(isFirmObject("F1/photos/a.jpg", "F1")).toBe(false);
        expect(isFirmObject("photos/F1/../F2/a.jpg", "F1")).toBe(false);
        expect(isFirmObject("exports/F1", "F1")).toBe(false);
    });

    it("a firm cannot read another firm's export", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        const started = await startExport(a.firmId, actor);
        await started.done;
        await expect(getExport(b.firmId, started.id)).rejects.toMatchObject({ status: 404 });
        await expect(getExport(a.firmId, "not-an-id")).rejects.toMatchObject({ status: 404 });
        expect((await getExport(a.firmId, started.id)).status).toBe("ready");
    });
});

describe("one export per firm, links, expiry", () => {
    it("a second start while one runs is 409 EXPORT_RUNNING; another firm is unaffected; the next one works afterwards", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        const first = await startExport(a.firmId, actor);
        await expect(startExport(a.firmId, actor)).rejects.toMatchObject({ status: 409, extra: { code: "EXPORT_RUNNING", id: first.id } });
        const other = await startExport(b.firmId, actor);
        await Promise.all([first.done, other.done]);
        const again = await startExport(a.firmId, actor);
        await again.done;
        expect((await getExport(a.firmId, again.id)).status).toBe("ready");
    });

    it("concurrent starts: exactly one wins", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const results = await Promise.allSettled([startExport(a.firmId, actor), startExport(a.firmId, actor), startExport(a.firmId, actor)]);
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        await (results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ done: Promise<void> }>).value.done;
    });

    it("an export that died with the server does not block the firm for ever", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const db = await getDb();
        await db.collection("dataExports").insertOne({ firmId: a.oid, status: "running", active: true, createdAt: new Date(), heartbeatAt: new Date(Date.now() - 2 * 3600_000), requestedBy: actor });
        const next = await startExport(a.firmId, actor);
        await next.done;
        expect((await getExport(a.firmId, next.id)).status).toBe("ready");
        expect(await db.collection("dataExports").countDocuments({ status: "failed", error: "The export was interrupted." })).toBe(1);
    });

    it("hands out the app's own download route (never a storage link), valid for 7 days, then the zip is removed", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const view = (await waitDone(a.firmId)) as { id: string; downloadUrl: string; expiresAt: string; bytes: number };
        expect(view.downloadUrl).toBe(`/api/firm-admin/exports/${view.id}/download`);
        expect(Date.parse(view.expiresAt) - Date.now()).toBeLessThanOrEqual(EXPORT_LINK_TTL_SECONDS * 1000);
        expect(Date.parse(view.expiresAt) - Date.now()).toBeGreaterThan(6.99 * 86_400_000);

        const download = await openExportDownload(a.firmId, view.id);
        const chunks: Buffer[] = [];
        for await (const chunk of download.stream) chunks.push(Buffer.from(chunk));
        const bytes = Buffer.concat(chunks);
        expect(bytes.length).toBe(view.bytes);
        expect(download.bytes).toBe(view.bytes);
        expect(readZip(bytes).has("manifest.json")).toBe(true);

        const later = new Date(Date.now() + 7 * 86_400_000 - 5000);
        expect((await getExport(a.firmId, view.id, later)).status).toBe("ready");
        const past = new Date(Date.now() + 7 * 86_400_000 + 1000);
        await expect(openExportDownload(a.firmId, view.id, past)).rejects.toMatchObject({ status: 404 });
        const expired = await getExport(a.firmId, view.id, past);
        expect(expired).toMatchObject({ status: "expired" });
        expect(expired).not.toHaveProperty("downloadUrl");
        expect(removed.some((n) => n.startsWith(`exports/${a.firmId}/`))).toBe(true);
    });

    it("another firm, an unknown id, and an export that is not ready cannot be downloaded", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        const started = await startExport(a.firmId, actor);
        await started.done;
        await expect(openExportDownload(b.firmId, started.id)).rejects.toMatchObject({ status: 404 });
        await expect(openExportDownload(a.firmId, "nope")).rejects.toMatchObject({ status: 404 });
        const db = await getDb();
        const { insertedId } = await db.collection("dataExports").insertOne({ firmId: a.oid, status: "running", active: false, createdAt: new Date(), requestedBy: actor });
        await expect(openExportDownload(a.firmId, insertedId.toString())).rejects.toMatchObject({ status: 404 });
    });

    it("a failed upload marks the export failed with a plain message and frees the firm", async () => {
        const a = await seedFirm("Firm A", "AAA");
        failUpload = true;
        const view = (await waitDone(a.firmId)) as { status: string; error: string };
        expect(view.status).toBe("failed");
        expect(view.error).not.toContain("storage down");
        failUpload = false;
        expect((await waitDone(a.firmId)).status).toBe("ready");
    });
});

describe("list (GET /api/firm-admin/exports)", () => {
    it("returns the caller firm's latest 10, newest first, with the same shape as the status view; never another firm's", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        const ids: string[] = [];
        for (let i = 0; i < 11; i++) {
            const started = await startExport(a.firmId, actor);
            await started.done;
            ids.push(started.id);
        }
        const other = await startExport(b.firmId, actor);
        await other.done;

        const { exports } = await listExports(a.firmId);
        expect(exports).toHaveLength(10);
        expect(exports.map((e) => e.id)).toEqual(ids.slice(1).reverse());
        expect(exports.every((e) => e.id !== other.id)).toBe(true);
        expect(exports[0]).toMatchObject({ status: "ready", downloadUrl: `/api/firm-admin/exports/${ids[10]}/download`, counts: { contacts: 3 } });
        expect(typeof exports[0].createdAt).toBe("string");
        expect(exports[0]).toEqual(await getExport(a.firmId, ids[10]));
        expect((await listExports(b.firmId)).exports.map((e) => e.id)).toEqual([other.id]);
        expect((await listExports(new ObjectId().toString())).exports).toEqual([]);
    });

    it("shows running, failed and expired exports without a download link", async () => {
        const a = await seedFirm("Firm A", "AAA");
        failUpload = true;
        const failed = await startExport(a.firmId, actor);
        await failed.done;
        failUpload = false;
        const ok = await startExport(a.firmId, actor);
        await ok.done;
        const db = await getDb();
        await db.collection("dataExports").updateOne({ _id: new ObjectId(ok.id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
        const { exports } = await listExports(a.firmId);
        expect(exports.map((e) => e.status)).toEqual(["expired", "failed"]);
        expect(exports.every((e) => !("downloadUrl" in e))).toBe(true);
        expect(exports[1].error).toBeTruthy();
    });
});

describe("both editions and read-only", () => {
    it("the route table lets exports through in read-only, in both editions, for GET and POST", () => {
        for (const [method, path] of [["POST", "/api/firm-admin/exports"], ["GET", "/api/firm-admin/exports/abc"], ["GET", "/api/firm-admin/exports/abc/download"], ["GET", "/api/firm-admin/exports"]] as const) {
            expect(matchRoute(path, method)).toMatchObject({ module: null, readOnlySafe: true, editions: ["saas", "single-firm"], exempt: false });
        }
    });

    it("works in SaaS (firm past its expiry, read-only) and in single-firm", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const db = await getDb();
        await db.collection("firms").updateOne({ _id: a.oid }, { $set: { subscriptionExpiryDate: new Date(Date.now() - 10 * 86_400_000) } });
        expect((await waitDone(a.firmId)).status).toBe("ready");
        process.env.SMARTCARE_EDITION = "single-firm";
        expect((await waitDone(a.firmId)).status).toBe("ready");
        delete process.env.SMARTCARE_EDITION;
    });

    it("the routes need a signed-in owner or firm admin", async () => {
        const post = await startRoute(new NextRequest("http://localhost/api/firm-admin/exports", { method: "POST" }), { params: {} });
        expect([401, 403]).toContain(post.status);
        const get = await getRoute(new NextRequest("http://localhost/api/firm-admin/exports/abc"), { params: { id: "abc" } });
        expect([401, 403]).toContain(get.status);
        const list = await listRoute(new NextRequest("http://localhost/api/firm-admin/exports"), { params: {} });
        expect([401, 403]).toContain(list.status);
        const download = await downloadRoute(new NextRequest("http://localhost/api/firm-admin/exports/abc/download"), { params: { id: "abc" } });
        expect([401, 403]).toContain(download.status);
        expect(await (await getDb()).collection("dataExports").countDocuments()).toBe(0);
    });
});

describe("export archive (archiver)", () => {
    it("streams empty, unicode-named and large entries into a zip that reads back and tests clean", async () => {
        const path = join(mkdtempSync(join(tmpdir(), "zip-test-")), "t.zip");
        const archive = new ExportArchive(path);
        const big = Buffer.alloc(3_000_000, "abcdefghij");
        await archive.addText("empty.txt", "");
        await archive.addText("dir/ünï.txt", "hello");
        await archive.addStream("big.bin", (async function* () { yield big.subarray(0, 1_000_000); yield big.subarray(1_000_000); })());
        await archive.finish();
        expect(archive.entryCount).toBe(3);
        const files = readZip(readFileSync(path));
        expect([...files.keys()]).toEqual(["empty.txt", "dir/ünï.txt", "big.bin"]);
        expect(files.get("dir/ünï.txt")!.toString()).toBe("hello");
        expect(files.get("big.bin")!.equals(big)).toBe(true);
        const unzip = spawnSync("unzip", ["-tq", path]);
        if (!unzip.error) expect(unzip.status, `${unzip.stdout}${unzip.stderr}`).toBe(0);
    });
});


describe("R2 review: M5 private zips, M6 limits, L5 secrets, L10 legacy files", () => {
    it("M5: the zip goes to a private bucket (never the public one) and is downloaded from there", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const view = (await waitDone(a.firmId)) as { id: string };
        expect(exportBucket()).not.toBe(getStorageConfig().bucket);
        expect(putBuckets).toEqual([exportBucket()]);
        expect(buckets.has(exportBucket())).toBe(true);
        expect(buckets.has(getStorageConfig().bucket)).toBe(false);
        const doc = await (await getDb()).collection("dataExports").findOne({ _id: new ObjectId(view.id) });
        expect(doc!.bucket).toBe(exportBucket());
        process.env.STORAGE_PRIVATE_BUCKET = "firm-private";
        expect(exportBucket()).toBe("firm-private");
        delete process.env.STORAGE_PRIVATE_BUCKET;
    });

    it("M5: a sweep deletes every firm's expired zips without anyone opening the list", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        await waitDone(a.firmId);
        await waitDone(b.firmId);
        expect(await sweepExpiredExports(new Date())).toBe(0);
        expect(await sweepExpiredExports(new Date(Date.now() + 8 * 86_400_000))).toBe(2);
        expect([...store.keys()].filter((k) => k.startsWith("exports/"))).toEqual([]);
        expect(await (await getDb()).collection("dataExports").countDocuments({ status: "expired" })).toBe(2);
    });

    it("M6: the 4th export in 24 hours is 429 EXPORT_LIMIT; another firm is unaffected; a new zip replaces the old one", async () => {
        process.env.EXPORT_MAX_PER_DAY = "3";
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        for (let i = 0; i < 3; i++) await waitDone(a.firmId);
        await expect(startExport(a.firmId, actor)).rejects.toMatchObject({ status: 429, extra: { code: "EXPORT_LIMIT" } });
        expect((await waitDone(b.firmId)).status).toBe("ready");
        expect([...store.keys()].filter((k) => k.startsWith(`exports/${a.firmId}/`))).toHaveLength(1);
        const response = await startRoute(new NextRequest("http://x.test/api/firm-admin/exports", { method: "POST" }), { params: Promise.resolve({}) });
        expect([401, 403, 429]).toContain(response.status);
    });

    it("M6: a zip over the size cap fails with a clear message and frees the firm", async () => {
        process.env.EXPORT_ZIP_MAX_BYTES = "100";
        const a = await seedFirm("Firm A", "AAA");
        const view = await waitDone(a.firmId);
        delete process.env.EXPORT_ZIP_MAX_BYTES;
        expect(view).toMatchObject({ status: "failed", error: expect.stringContaining("too large") });
        expect((await waitDone(a.firmId)).status).toBe("ready");
    });

    it("L5: one-time codes and secrets are left out of every collection; a stray % in a stored string does not break the export", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const db = await getDb();
        await db.collection("onSiteRequests").updateOne({ firmId: a.oid }, { $set: { pendingOtp: { code: "482913", expiresAt: new Date() }, closureOtpUsed: "771144", note: "ok" } });
        await db.collection("serviceRequests").updateOne({ firmId: a.oid, rmaNumber: "AAA-2" }, { $set: { pendingOtp: { code: "552266" }, details: { link: `${getStorageConfig().publicBase}/photos/${a.firmId}/100%.jpg` } } });
        const view = await waitDone(a.firmId);
        expect(view.status).toBe("ready");
        const zip = readZip(store.get([...store.keys()].find((k) => k.startsWith("exports/"))!)!);
        const all = [...zip.values()].map((v) => v.toString()).join("\n");
        for (const secret of ["482913", "771144", "552266", "pendingOtp", "closureOtpUsed"]) expect(all).not.toContain(secret);
        expect(zip.get("data/onSiteRequests.jsonl")!.toString()).toContain('"note":"ok"');
    });

    it("L10: an older SaaS path is included when the firm's own record links it, never when it carries another firm's id; not in single-firm", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const other = new ObjectId().toString();
        store.set("slips/AAA-2.pdf", Buffer.from("slip"));
        store.set(`photos/${other}/x.jpg`, Buffer.from("other"));
        const { publicBase } = getStorageConfig();
        await (await getDb()).collection("serviceRequests").updateOne({ firmId: a.oid, rmaNumber: "AAA-2" }, { $set: { slip: `${publicBase}/slips/AAA-2.pdf`, theirs: `${publicBase}/photos/${other}/x.jpg` } });
        await waitDone(a.firmId);
        const zip = readZip(store.get([...store.keys()].find((k) => k.startsWith("exports/"))!)!);
        expect(zip.get("files/slips/AAA-2.pdf")!.toString()).toBe("slip");
        expect(zip.has(`files/photos/${other}/x.jpg`)).toBe(false);
        expect(zip.get("files.csv")!.toString()).toContain('slips/AAA-2.pdf,4,yes,"older path');

        store.clear();
        process.env.SMARTCARE_EDITION = "single-firm";
        store.set("slips/AAA-2.pdf", Buffer.from("slip"));
        await waitDone(a.firmId);
        const single = readZip(store.get([...store.keys()].find((k) => k.startsWith("exports/"))!)!);
        expect(single.has("files/slips/AAA-2.pdf")).toBe(false);
    });

    it("N3: a firm cannot pull another firm's older file into its export by storing that file's link in its own record", async () => {
        const a = await seedFirm("Firm A", "AAA");
        const b = await seedFirm("Firm B", "BBB");
        store.set("slips/BBB-1.pdf", Buffer.from("b-slip"));
        store.set("slips/AAA-1.pdf", Buffer.from("a-slip"));
        const { publicBase } = getStorageConfig();
        const db = await getDb();
        await db.collection("serviceRequests").updateOne({ firmId: b.oid, rmaNumber: "BBB-1" }, { $set: { slip: `${publicBase}/slips/BBB-1.pdf` } });
        // firm A links B's slip from its own record, and also its own slip with a query string (not the exact key)
        await db.collection("serviceRequests").updateOne({ firmId: a.oid, rmaNumber: "AAA-1" }, { $set: { stolen: `${publicBase}/slips/BBB-1.pdf`, own: `${publicBase}/slips/AAA-1.pdf?x=1` } });
        const zipOf = async (firm: Seeded) => {
            store.forEach((_v, k) => k.startsWith("exports/") && store.delete(k));
            await waitDone(firm.firmId);
            return readZip(store.get([...store.keys()].find((k) => k.startsWith("exports/"))!)!);
        };
        const zipA = await zipOf(a);
        expect(zipA.has("files/slips/BBB-1.pdf")).toBe(false);
        expect(zipA.has("files/slips/AAA-1.pdf")).toBe(false);
        expect(zipA.get("files.csv")!.toString()).toContain("not attributable");
        expect((await zipOf(b)).get("files/slips/BBB-1.pdf")!.toString()).toBe("b-slip");
    });

    it("N6: a missing private bucket is created and logged; one with a public policy is refused and nothing is stored in it", async () => {
        const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
        const a = await seedFirm("Firm A", "AAA");
        expect((await waitDone(a.firmId)).status).toBe("ready");
        expect(info.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/created the private export bucket.*no public policy/);

        buckets.add(exportBucket());
        policies.set(exportBucket(), JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { AWS: ["*"] }, Action: ["s3:GetObject"], Resource: [`arn:aws:s3:::${exportBucket()}/*`] }] }));
        resetExportBucketChecks();
        putBuckets.length = 0;
        const refused = await waitDone(a.firmId);
        expect(refused).toMatchObject({ status: "failed" });
        expect(putBuckets).toEqual([]);
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining("has a public policy"));

        policies.set(exportBucket(), JSON.stringify({ Statement: [{ Effect: "Allow", Principal: { AWS: ["arn:aws:iam::1:user/x"] }, Action: "s3:GetObject" }] }));
        resetExportBucketChecks();
        expect((await waitDone(a.firmId)).status).toBe("ready");
    });

    it("M6: with less than 5 GB free in the staging folder the export is refused with 503 EXPORT_DISK_LOW and nothing is queued", async () => {
        const a = await seedFirm("Firm A", "AAA");
        disk.freeBytes = 4 * 1024 ** 3;
        await expect(startExport(a.firmId, actor)).rejects.toMatchObject({ status: 503, extra: { code: "EXPORT_DISK_LOW" }, message: expect.stringContaining("disk space") });
        expect(await (await getDb()).collection("dataExports").countDocuments({ firmId: a.oid })).toBe(0);
        disk.freeBytes = 5 * 1024 ** 3;
        expect((await waitDone(a.firmId)).status).toBe("ready");
    });
});
