import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { type Contact } from "@/lib/models/contact.model";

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
 * Creates a new contact for a firm.
 * @param {Omit<Contact, '_id' | 'createdAt'>} contactData - The data for the new contact.
 * @returns {Promise<Contact>} The newly created contact.
 */
export async function createContact(contactData: Omit<Contact, '_id' | 'createdAt'>): Promise<Contact> {
    const { db } = await connectToDatabase();
    const newContact = {
        ...contactData,
        firmId: new ObjectId(contactData.firmId),
        createdAt: new Date(),
    };
    const result = await db.collection('contacts').insertOne(newContact as any);
    return { ...newContact, _id: result.insertedId };
}

/**
 * Updates an existing contact.
 * @param {string} contactId - The ID of the contact to update.
 * @param {string} firmId - The firm ID to verify ownership.
 * @param {Partial<Contact>} updateData - The data to update.
 * @returns {Promise<boolean>} True if the update was successful.
 */
export async function updateContact(contactId: string, firmId: string, updateData: Partial<Contact>): Promise<boolean> {
    const { db } = await connectToDatabase();
    const { name, phone, email, address, type } = updateData;
    
    const result = await db.collection('contacts').updateOne(
        { 
            _id: new ObjectId(contactId), 
            firmId: new ObjectId(firmId)
        },
        { 
            $set: { name, phone, email, address, type }
        }
    );

    if (result.matchedCount === 0) {
        throw new Error("Contact not found or you do not have permission to edit it.");
    }
    return result.modifiedCount > 0;
}
