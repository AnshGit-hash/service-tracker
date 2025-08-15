import { type NextRequest, NextResponse } from "next/server";
import { ObjectId, WithId, Document } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

interface Contact {
    _id: ObjectId;
    name: string;
    phone: string;
    email: string;
    address: string;
    type: 'customer' | 'dealer';
    createdAt: Date;
}

interface Firm {
    _id: ObjectId;
    contacts?: Contact[];
    name: string; 
}

async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || !decodedToken.firmId) {
        return { decodedToken: null, error: NextResponse.json({ error: "Invalid token or missing firm information." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}

/**
 * GET handler to fetch all contacts for the user's firm.
 */
export async function GET(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const { db } = await connectToDatabase();
        const firmCollection = db.collection<Firm>('firms');
        const firm = await firmCollection.findOne(
            { _id: new ObjectId(firmId as string) },
            { projection: { contacts: 1 } }
        );

        if (!firm) {
            return NextResponse.json([], { status: 200 });
        }

        return NextResponse.json(firm.contacts || []);
    } catch (err) {
        console.error("Failed to fetch contacts:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

/**
 * POST handler to create a new contact within the user's firm.
 */
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const contactData = await request.json();
        const { name, phone, email, address, type } = contactData;

        if (!name || !phone || !type) {
            return NextResponse.json({ error: "Name, phone, and type are required for a new contact." }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        const newContact: Contact = {
            _id: new ObjectId(),
            name,
            phone,
            email: email || "",
            address: address || "",
            type,
            createdAt: new Date(),
        };

        const firmCollection = db.collection<Firm>('firms');
        const result = await firmCollection.updateOne(
            { _id: new ObjectId(firmId as string) },
            { $push: { contacts: newContact as any } }
        );

        if (result.modifiedCount === 0) {
            throw new Error("Failed to add contact to the firm. The firm may not exist.");
        }

        return NextResponse.json(newContact, { status: 201 });

    } catch (err: any) {
        console.error("Failed to create contact:", err);
        return NextResponse.json({ error: err.message || "An internal server error occurred." }, { status: 500 });
    }
}

/**
 * PUT handler to update an existing contact within the user's firm.
 */
export async function PUT(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const updateData = await request.json();
        const { contactId, name, phone, email, address, type } = updateData;

        if (!contactId) {
            return NextResponse.json({ error: "Contact ID is required for an update." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const firmCollection = db.collection<Firm>('firms');

        // This query finds the firm and the specific contact within the contacts array.
        // The positional `$` operator is then used in the `$set` stage to update the correct element.
        const result = await firmCollection.updateOne(
            { 
                _id: new ObjectId(firmId as string), 
                "contacts._id": new ObjectId(contactId) 
            },
            { 
                $set: {
                    "contacts.$.name": name,
                    "contacts.$.phone": phone,
                    "contacts.$.email": email,
                    "contacts.$.address": address,
                    "contacts.$.type": type,
                }
            }
        );

        if (result.modifiedCount === 0) {
            // This can happen if the contactId doesn't exist or if the data sent was identical to the existing data.
            return NextResponse.json({ message: "No changes were made to the contact." }, { status: 200 });
        }

        return NextResponse.json({ message: "Contact updated successfully." }, { status: 200 });

    } catch (err: any) {
        console.error("Failed to update contact:", err);
        return NextResponse.json({ error: err.message || "An internal server error occurred." }, { status: 500 });
    }
}