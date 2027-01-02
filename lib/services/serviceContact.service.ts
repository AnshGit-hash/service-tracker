import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { ServiceContact } from "@/lib/models/serviceContact.model";
import { localPhoneDigits, phoneMatchFilter } from "@/lib/utils/phone";

export async function getServiceContactsByFirm(firmId: string): Promise<ServiceContact[]> {
    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(firmId);
    const serviceContactsCollection = db.collection<ServiceContact>("service_contacts");
    const legacyServiceCenters = await db.collection("contacts")
        .find({ firmId: firmObjectId, type: "service_center" })
        .toArray();

    for (const legacy of legacyServiceCenters) {
        const existing = await serviceContactsCollection.findOne({
            firmId: firmObjectId,
            $or: [
                { legacyContactId: legacy._id },
                { name: legacy.name, phone: legacy.phone }
            ]
        });

        if (!existing) {
            await serviceContactsCollection.insertOne({
                firmId: firmObjectId,
                name: legacy.name || "",
                phone: legacy.phone || "",
                email: legacy.email || "",
                address: legacy.address || "",
                createdAt: legacy.createdAt || new Date(),
                legacyContactId: legacy._id,
            } as ServiceContact);
        }
    }

    return await db.collection<ServiceContact>("service_contacts")
        .find({ firmId: firmObjectId })
        .sort({ name: 1 })
        .toArray();
}

export async function createServiceContact(contactData: {
    firmId: string;
    name: string;
    phone: string;
    email?: string;
    address?: string;
}): Promise<ServiceContact> {
    const name = contactData.name.trim();
    const phone = contactData.phone.trim();

    if (!name || !phone) {
        throw new Error("Service center name and phone are required.");
    }

    const { db } = await connectToDatabase();
    const newContact: Omit<ServiceContact, "_id"> = {
        firmId: new ObjectId(contactData.firmId),
        name,
        phone,
        email: contactData.email?.trim() || "",
        address: contactData.address?.trim() || "",
        createdAt: new Date(),
    };

    const result = await db.collection<ServiceContact>("service_contacts").insertOne(newContact as ServiceContact);
    return { ...newContact, _id: result.insertedId };
}

/** Whether a typed phone is a number that can tell two centers apart: not "NA", "-", "0" or "0000000000". */
function isRealPhone(phone: string): boolean {
    const digits = localPhoneDigits(phone);
    return digits.length >= 6 && !/^(\d)\1*$/.test(digits);
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The firm's saved service center for a name typed in a status form, so the next form can pick it. One with the
 * same phone (when a phone was typed) or the same name, whatever its case or outer spaces, is reused; otherwise
 * a new one is saved. The phone is optional in the status form, so a center saved here can have an empty one: it
 * has no portal login and gets no "challan sent" notice until a phone is known. A phone or address typed later
 * fills an empty one; nothing already saved is overwritten.
 */
export async function findOrCreateServiceContact(data: {
    firmId: string;
    name: string;
    phone?: string;
    address?: string;
}): Promise<{ contact: ServiceContact; created: boolean }> {
    const name = String(data.name ?? "").trim();
    const typedPhone = String(data.phone ?? "").trim();
    // A placeholder is no phone: matched on it, two different centers would become one.
    const phone = isRealPhone(typedPhone) ? typedPhone : "";
    const address = String(data.address ?? "").trim();
    if (!name) throw new Error("Service center name is required.");

    // Also brings centers still kept as old contacts into the list, so one of them is found rather than saved again.
    await getServiceContactsByFirm(data.firmId);

    const { db } = await connectToDatabase();
    const firmId = new ObjectId(data.firmId);
    const contacts = db.collection<ServiceContact>("service_contacts");
    const oldestFirst = { sort: { createdAt: 1, _id: 1 } } as const;

    const byPhone = phone ? await contacts.findOne({ firmId, ...phoneMatchFilter(phone) } as any, oldestFirst) : null;
    const existing = byPhone ?? (await contacts.findOne({ firmId, name: { $regex: `^\\s*${escapeRegex(name)}\\s*$`, $options: "i" } }, oldestFirst));
    if (existing) {
        const missing: Partial<Pick<ServiceContact, "phone" | "address">> = {};
        if (phone && !String(existing.phone ?? "").trim()) missing.phone = phone;
        if (address && !String(existing.address ?? "").trim()) missing.address = address;
        if (Object.keys(missing).length === 0) return { contact: existing, created: false };
        await contacts.updateOne({ _id: existing._id, firmId }, { $set: missing });
        return { contact: { ...existing, ...missing }, created: false };
    }

    const newContact: Omit<ServiceContact, "_id"> = { firmId, name, phone, email: "", address, createdAt: new Date() };
    const result = await contacts.insertOne(newContact as ServiceContact);
    return { contact: { ...newContact, _id: result.insertedId }, created: true };
}
