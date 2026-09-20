import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getDeletedServiceRequestById } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }

        const deletedRequest = await getDeletedServiceRequestById(params.id, token.firmId);
        if (!deletedRequest) {
            return NextResponse.json({ error: "Deleted service request not found." }, { status: 404 });
        }

        return NextResponse.json(deletedRequest);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to fetch deleted service request.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin']);
