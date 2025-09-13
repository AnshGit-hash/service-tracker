import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateServiceRequestStatus, updateServiceRequestInfo } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

// GET handler for a single service request would go here

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const body = await request.json();

        // Decide which service to call based on the request body content
        if (body.status && body.details) {
            // This is a status update
            await updateServiceRequestStatus(id, token.firmId, token.id, body.status, body.details);
        } else {
            // This is an information update
            await updateServiceRequestInfo(id, token.firmId, token.id, body);
        }

        return NextResponse.json({ message: "Update successful" });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee']);
