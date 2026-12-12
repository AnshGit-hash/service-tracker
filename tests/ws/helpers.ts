import { ObjectId, type Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { DecodedToken } from "@/lib/models/user.model";

export type Actor = Pick<DecodedToken, "id" | "role" | "firmId" | "name" | "branchId">;

export type Mode = "off" | "shadow" | "on" | "inherit";

export async function getDb(): Promise<Db> {
    const { db } = await connectToDatabase();
    if (!db.databaseName.endsWith("_test")) throw new Error(`Refusing to touch ${db.databaseName}: not a _test database.`);
    return db;
}

/**
 * Empties every collection (indexes stay, so the unique anchor index keeps working). The single-owner index is dropped: tests seed
 * several owners, and a test that needs the index creates it (`ensureOwnerIndex`).
 */
export async function resetAll() {
    const db = await getDb();
    for (const c of await db.listCollections().toArray()) {
        await db.collection(c.name).deleteMany({});
    }
    await db.collection("users").dropIndex("single_owner").catch(() => undefined);
}

export interface World {
    db: Db;
    firmId: string;
    firmOid: ObjectId;
    adminId: string;
    empId: string;
    contactId: string;
    productId: string;
    companyId: string;
    admin: Actor;
    emp: Actor;
}

let phoneSeq = 0;
const nextPhone = () => `98${String(10_000_000 + ++phoneSeq).padStart(8, "0")}`;

export async function seedFirm(name = "Firm A", mode: Mode = "on"): Promise<World> {
    const db = await getDb();
    const firmOid = new ObjectId();
    await db.collection("firms").insertOne({ _id: firmOid, name, enableWhatsApp: false, ...(mode === "inherit" ? {} : { serialAnchorMode: mode }) });
    const mkUser = async (role: Actor["role"], label: string): Promise<Actor> => {
        const _id = new ObjectId();
        await db.collection("users").insertOne({ _id, role, name: `${label} ${name}`, phone: nextPhone(), email: `${label}-${_id}@x.test`, status: "active", firmId: firmOid, area: "N", pincode: "110001" });
        return { id: _id.toString(), role, firmId: firmOid.toString(), name: `${label} ${name}`, branchId: null };
    };
    const admin = await mkUser("firmAdmin", "admin");
    const emp = await mkUser("employee", "emp");
    const companyOid = new ObjectId();
    await db.collection("companies").insertOne({ _id: companyOid, firmId: firmOid, name: "Acme" });
    const productOid = new ObjectId();
    await db.collection("products").insertOne({ _id: productOid, firmId: firmOid, name: "Split AC", modelNo: "X1", warranty: 12, companyId: companyOid });
    const contact = await seedContact({ db, firmOid } as World, "Rahul");
    return { db, firmId: firmOid.toString(), firmOid, adminId: admin.id, empId: emp.id, contactId: contact, productId: productOid.toString(), companyId: companyOid.toString(), admin, emp };
}

export async function seedContact(w: Pick<World, "db" | "firmOid">, name: string, phone = nextPhone()): Promise<string> {
    const _id = new ObjectId();
    await w.db.collection("contacts").insertOne({ _id, firmId: w.firmOid, name, phone, type: "customer", email: "", address: "x", createdAt: new Date() });
    return _id.toString();
}

export async function setMode(w: World, mode: Mode) {
    await w.db.collection("firms").updateOne({ _id: w.firmOid }, mode === "inherit" ? { $unset: { serialAnchorMode: "" } } : { $set: { serialAnchorMode: mode } });
}

export type RmaItemInput = { serial: string; date?: string | null; problem?: string };

export function rmaBody(w: World, items: RmaItemInput[], contactId = w.contactId) {
    return {
        contactId,
        servicedProducts: [
            {
                productId: w.productId,
                productName: "Split AC",
                modelNo: "X1",
                companyId: w.companyId,
                companyName: "Acme",
                quantity: items.length,
                items: items.map((i) => ({ serialNumber: i.serial, problemDescription: i.problem ?? "Not cooling", purchaseDate: i.date ?? "", inWarranty: true, serviceCharge: 0 })),
            },
        ],
        billReferenceNo: "",
        overallServiceCharge: 0,
    };
}

export async function createRma(w: World, items: RmaItemInput[], contactId = w.contactId) {
    const svc = await import("@/lib/services/serviceRequest.service");
    const created = await svc.createServiceRequest(rmaBody(w, items, contactId), w.firmId, w.emp.id);
    return { id: created._id.toString(), rmaCode: created.rmaCode, items: created.servicedProducts.flatMap((p) => p.items) };
}

export async function getRma(w: World, id: string) {
    return (await w.db.collection("serviceRequests").findOne({ _id: new ObjectId(id) })) as any;
}

export async function rmaItem(w: World, id: string, serial: string) {
    const rma = await getRma(w, id);
    return rma.servicedProducts.flatMap((p: any) => p.items).find((i: any) => i.serialNumber === serial);
}

/** Closes an RMA item as a same-day replacement (the OTP the service demands is planted first). */
export async function replaceSameDay(w: World, rmaId: string, oldSerial: string, newSerial: string, extra: Record<string, unknown> = {}) {
    const svc = await import("@/lib/services/serviceRequest.service");
    await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 600_000), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: [oldSerial] } } });
    await svc.updateServiceRequestItemStatus(rmaId, oldSerial, w.firmId, w.emp.id, "same_day_replacement", { replacements: [{ oldSerial, newSerial }], ...extra }, "123456", false);
}

export async function editRma(w: World, rmaId: string, items: RmaItemInput[], contactId = w.contactId) {
    const svc = await import("@/lib/services/serviceRequest.service");
    return svc.updateServiceRequestInfo(rmaId, w.firmId, w.emp.id, rmaBody(w, items, contactId));
}

export async function anchorDoc(w: World, serial: string) {
    const { serialKeyOf } = await import("@/lib/utils/serial-key");
    return (await w.db.collection("serialPurchaseAnchors").findOne({ firmId: w.firmOid, serialKey: serialKeyOf(serial) })) as any;
}

export const day = (v: unknown) => (v ? new Date(v as any).toISOString().slice(0, 10) : null);

export async function view(w: World, serial: string, opts: Record<string, unknown> = {}) {
    const svc = await import("@/lib/services/serialAnchor.service");
    return svc.getAnchorView(w.firmId, serial, { role: "firmAdmin", ...opts } as any);
}

export async function rejects(promise: Promise<unknown>): Promise<any> {
    try {
        await promise;
    } catch (e) {
        return e;
    }
    throw new Error("expected the call to fail, but it succeeded");
}
