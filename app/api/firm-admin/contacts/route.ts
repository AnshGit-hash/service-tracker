import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) { return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) }; }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || !decodedToken.firmId) { return { decodedToken: null, error: NextResponse.json({ error: "Invalid token or missing firm information." }, { status: 403 }) }; }
    return { decodedToken, error: null };
}

export async function GET(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    try {
        const { db } = await connectToDatabase();
        const contacts = await db.collection('contacts').find({
            firmId: new ObjectId(decodedToken.firmId as string)
        }).toArray();
        return NextResponse.json(contacts);
    } catch (err) {
        console.error("Failed to fetch contacts:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    try {
        const contactData = await request.json();
        const { name, phone, email, address, type } = contactData;

        if (!name || !phone || !type) {
            return NextResponse.json({ error: "Name, phone, and type are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const newContact = {
            _id: new ObjectId(),
            firmId: new ObjectId(decodedToken.firmId as string),
            name, phone, type,
            email: email || "Not Provided",
            address: address || "Not Provided",
            createdAt: new Date(),
        };
        await db.collection('contacts').insertOne(newContact);
        return NextResponse.json(newContact, { status: 201 });
    } catch (err: any) {
        console.error("Failed to create contact:", err);
        return NextResponse.json({ error: err.message || "An internal server error occurred." }, { status: 500 });
    }
}

export async function PUT(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    try {
        const updateData = await request.json();
        const { contactId, name, phone, email, address, type } = updateData;

        if (!contactId) {
            return NextResponse.json({ error: "Contact ID is required for an update." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const result = await db.collection('contacts').updateOne(
            { 
                _id: new ObjectId(contactId), 
                firmId: new ObjectId(decodedToken.firmId as string)
            },
            { 
                $set: { name, phone, email, address, type }
            }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Contact not found or you do not have permission to edit it." }, { status: 404 });
        }
        return NextResponse.json({ message: "Contact updated successfully." }, { status: 200 });
    } catch (err: any) {
        console.error("Failed to update contact:", err);
        return NextResponse.json({ error: err.message || "An internal server error occurred." }, { status: 500 });
    }
}