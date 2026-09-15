import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getContactsByFirm, createContact, updateContact } from "@/lib/services/contact.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const contacts = await getContactsByFirm(token.firmId);
        return NextResponse.json(contacts);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const body = await request.json();
        const { name, phone, type } = body;
        if (!name || !phone || !type) {
            return NextResponse.json({ error: "Name, phone, and type are required." }, { status: 400 });
        }
        const newContact = await createContact({ ...body, firmId: token.firmId });
        return NextResponse.json(newContact, { status: 201 });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const putHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const body = await request.json();
        const { contactId } = body;
        if (!contactId) {
            return NextResponse.json({ error: "Contact ID is required for an update." }, { status: 400 });
        }
        await updateContact(contactId, token.firmId, body);
        return NextResponse.json({ message: "Contact updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], ['contacts', 'service-requests']);
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], ['contacts', 'service-requests']);
export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], ['contacts', 'service-requests']);