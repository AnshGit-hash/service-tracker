import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { createServiceContact, getServiceContactsByFirm } from "@/lib/services/serviceContact.service";

const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const contacts = await getServiceContactsByFirm(token.firmId);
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
        const newContact = await createServiceContact({ ...body, firmId: token.firmId });
        return NextResponse.json(newContact, { status: 201 });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        if (errorMessage.includes("required")) {
            return NextResponse.json({ error: errorMessage }, { status: 400 });
        }
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["firmAdmin", "employee"], ["transport-challans", "service-requests"]);
export const POST = withAuth(postHandler, ["firmAdmin", "employee"], ["transport-challans", "service-requests"]);
