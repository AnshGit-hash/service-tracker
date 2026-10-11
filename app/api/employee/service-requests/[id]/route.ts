import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateServiceRequestInfo, getServiceRequestById } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const body = await readJsonObject(request);

        // This handler is only for information updates: it cannot change an item's status (that needs the
        // customer's OTP and goes through the status routes).
        const { items } = await updateServiceRequestInfo(id, token.firmId, token.id, body);

        return NextResponse.json({ message: "Update successful", items });

    } catch (err) {
        return errorResponse(err, "An unknown error occurred", { exposeUnexpectedMessage: true });
    }
};


const getHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const serviceRequest = await getServiceRequestById(id, token.firmId);

        if (!serviceRequest) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }
        return NextResponse.json(serviceRequest);

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'service-requests');
export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'service-requests');