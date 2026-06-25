import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { ServiceContact } from "@/lib/models/serviceContact.model";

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
