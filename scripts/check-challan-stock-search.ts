/**
 * Scenario check for the transport-challan stock search (GET /api/firm-admin/transport-challans/stock?search=),
 * run against a THROWAWAY local MongoDB:
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=challan_search npx tsx scripts/check-challan-stock-search.ts
 *
 * The search text used to become a regular expression as typed, so "(" or "SN+1" made the query fail with a
 * server error instead of matching the text. The native `canvas` module and MinIO (PDF code) are stubbed.
 */
import Module from "module";
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
    if (request === "canvas") return { createCanvas: () => ({ getContext: () => ({}) }) };
    if (request === "minio") return { Client: class { async putObject() {} async removeObject() {} } };
    return origLoad.call(this, request, ...rest);
};
import { ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(uri)) {
    console.error("Refusing to run: MONGODB_URI must be a local mongod (this script wipes the database).");
    process.exit(2);
}
let failures = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`); if (!ok) failures++; };

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const { getServiceStock } = await import("../lib/services/transportChallan.service");
    const { db } = await connectToDatabase();
    await db.dropDatabase();

    const firmId = new ObjectId(), otherFirm = new ObjectId(), userId = new ObjectId(), contactId = new ObjectId();
    await db.collection("contacts").insertOne({ _id: contactId, firmId, name: "Meera Sharma", phone: "9822222222", type: "customer" });
    const item = (serial: string, status = "in_for_service") => ({ serialNumber: serial, problemDescription: "No video", inWarranty: false, serviceCharge: 0, status });
    const rma = (code: string, serials: string[], extra: any = {}) => ({
        _id: new ObjectId(), firmId, contactId, rmaCode: code, status: "in_for_service", createdByUserId: userId, createdAt: new Date(), updatedAt: new Date(),
        servicedProducts: [{ productId: new ObjectId(), productName: "4MP Camera", modelNo: "ZL-4MP", companyName: "Zoel", quantity: serials.length, items: serials.map((s) => item(s)) }],
        statusUpdates: [], serviceCenterStatusUpdates: [], ...extra,
    });
    await db.collection("serviceRequests").insertMany([
        rma("2026-AAA111", ["ZL08FGS2Y2511BAI26961"]),
        rma("2026-BBB222", ["SN+1", "SN(2)", "AB.CD"]),
        rma("2026-CCC333", ["PLAIN9"]),
        { ...rma("2026-OTHER1", ["ZL08FGS2Y2511BAI26961"]), firmId: otherFirm },
    ]);
    const find = async (q: string) => (await getServiceStock(String(firmId), q)).map((i: any) => i.serialNumber).sort();
    const noThrow = async (q: string) => { try { await find(q); return true; } catch { return false; } };

    check("no search lists every unit of this firm", (await find("")).length === 5);
    check("a serial number finds its unit", JSON.stringify(await find("ZL08FGS2Y2511BAI26961")) === JSON.stringify(["ZL08FGS2Y2511BAI26961"]));
    check("part of a serial, any case", JSON.stringify(await find("bai269")) === JSON.stringify(["ZL08FGS2Y2511BAI26961"]));
    check("an RMA code finds all its units", JSON.stringify(await find("2026-BBB")) === JSON.stringify(["AB.CD", "SN(2)", "SN+1"]));
    check("another firm's unit never shows", (await getServiceStock(String(firmId), "")).every((i: any) => i.rmaCode !== "2026-OTHER1"));
    check("a '+' in the search is matched as a '+'", JSON.stringify(await find("SN+1")) === JSON.stringify(["SN+1"]), JSON.stringify(await find("SN+1")));
    check("brackets in the search do not break it", await noThrow("(") && await noThrow("SN(2") && JSON.stringify(await find("SN(2)")) === JSON.stringify(["SN(2)"]));
    check("a '.' matches only a '.', not any character", JSON.stringify(await find("AB.CD")) === JSON.stringify(["AB.CD"]) && (await find("A.C")).length === 0);
    check("other pattern characters are harmless", await noThrow("[") && await noThrow("\\") && await noThrow("*") && await noThrow("a|b") && await noThrow("^$?{1}"));
    check("text nobody has finds nothing", (await find("ZZZ-NOPE")).length === 0);

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
