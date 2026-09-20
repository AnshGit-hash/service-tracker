import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { deleteServiceRequest } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const deleteHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;

        await deleteServiceRequest(id, token.firmId, token.id);

        return NextResponse.json({ message: "Service request deleted successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const DELETE = withAuth(deleteHandler, ['firmAdmin', 'employee'], 'service-requests');