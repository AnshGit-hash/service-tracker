import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId, type Db } from "mongodb";
import { type Contact } from "@/lib/models/contact.model";
import { HttpError } from "@/lib/security/validation";
import { contactByPhone, phoneMatchFilter, sameContactPhone } from "@/lib/utils/phone";

/** `exactOnly`: only the same number written the same way counts as taken (see the contacts route for who asks for that). */
interface NumberCheck { exactOnly?: boolean }

const isDuplicateKey = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

/**
 * The firm's customer or dealer that already has this number, or null. Old service center rows are left out: no form shows them,
 * so they only matter when the database itself refuses the number.
 */
async function contactWithPhone(db: Db, firmId: ObjectId, phone: string, { exactOnly }: NumberCheck, exceptId?: ObjectId) {
    const found = await db.collection<Contact>("contacts")
        .find({ firmId, type: { $nin: ["service_center" as never] }, ...(exactOnly ? { phone } : phoneMatchFilter(phone)), ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
        .sort({ _id: 1 }).limit(20).toArray();
    return contactByPhone(found, phone) ?? null;
}

/** The answer for a number that is taken: who has it, and the contact itself so a form can offer it. */
function numberTaken(contact: Contact): HttpError {
    const { _id, name, phone, email, address } = contact;
    const type: string = contact.type;
    // Not a customer or dealer, so it is named but not offered.
    if (type === "service_center") return new HttpError(`This number is already saved as the service center ${name}.`, 409, { code: "CONTACT_PHONE_EXISTS" });
    return new HttpError(`This number is already saved as ${name}${type ? ` (${type})` : ""}.`, 409, {
        code: "CONTACT_PHONE_EXISTS",
        existing: { _id, name, phone, email: email ?? "", address: address ?? "", type },
    });
}

/** Runs a write; when the database's own one-number-per-firm rule refuses it, says who has the number. */
async function orNumberTaken<T>(db: Db, firmId: ObjectId, phone: string | undefined, write: () => Promise<T>): Promise<T> {
    try {
        return await write();
    } catch (error) {
        const existing = phone && isDuplicateKey(error) ? await db.collection<Contact>("contacts").findOne({ firmId, phone }) : null;
        throw existing ? numberTaken(existing) : error;
    }
}

/**
 * Fetches all contacts for a given firm.
 * @param {string} firmId - The ID of the firm.
 * @returns {Promise<Contact[]>} A list of contacts.
 */
export async function getContactsByFirm(firmId: string): Promise<Contact[]> {
    const { db } = await connectToDatabase();
    const contacts = await db.collection<Contact>('contacts').find({
        firmId: new ObjectId(firmId),
        type: { $ne: 'service_center' }
    }).toArray();
    return contacts;
}

/**
 * Creates a new contact for a firm. A number the firm already has is refused with a 409 that names the contact.
 * @param {Omit<Contact, '_id' | 'createdAt'>} contactData - The data for the new contact.
 * @returns {Promise<Contact>} The newly created contact.
 */
export async function createContact(contactData: Omit<Contact, '_id' | 'createdAt'>, check: NumberCheck = {}): Promise<Contact> {
    const { db } = await connectToDatabase();
    const firmId = new ObjectId(contactData.firmId);
    const phone = contactData.phone.trim();
    const newContact = {
        ...contactData,
        phone,
        firmId,
        createdAt: new Date(),
    };
    const existing = await contactWithPhone(db, firmId, phone, check);
    if (existing) throw numberTaken(existing);
    const result = await orNumberTaken(db, firmId, phone, () => db.collection('contacts').insertOne(newContact));
    return { ...newContact, _id: result.insertedId };
}

/**
 * Updates an existing contact.
 * @param {string} contactId - The ID of the contact to update.
 * @param {string} firmId - The firm ID to verify ownership.
 * @param {Partial<Contact>} updateData - The data to update.
 * @returns {Promise<boolean>} True if the update was successful.
 */
export async function updateContact(contactId: string, firmId: string, updateData: Partial<Contact>, check: NumberCheck = {}): Promise<boolean> {
    const { db } = await connectToDatabase();
    const { name, email, address, type } = updateData;
    const own = { _id: new ObjectId(contactId), firmId: new ObjectId(firmId) };

    const current = await db.collection<Contact>('contacts').findOne(own, { projection: { phone: 1 } });
    if (!current) throw new HttpError("Contact not found or you do not have permission to edit it.", 404);

    // Only a changed number is written and checked: contacts saved twice in the past must stay editable, also when the number was
    // stored with a stray space that the mobile app's form removes.
    const typed = updateData.phone?.trim();
    const phone = typed && typed === String(current.phone ?? "").trim() ? current.phone : typed;
    if (phone && !sameContactPhone(current.phone, phone)) {
        const existing = await contactWithPhone(db, own.firmId, phone, check, own._id);
        if (existing) throw numberTaken(existing);
    }
    const result = await orNumberTaken(db, own.firmId, phone, () => db.collection('contacts').updateOne(own, { $set: { name, phone, email, address, type } }));
    return result.modifiedCount > 0;
}
