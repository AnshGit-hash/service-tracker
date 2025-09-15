import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getDeletedServiceRequestsByFirm } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        
        const deletedLogs = await getDeletedServiceRequestsByFirm(token.firmId);
        return NextResponse.json(deletedLogs);

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to fetch deletion logs.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin']);