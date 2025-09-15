import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateServiceRequestItemStatus } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string, serialNumber: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id, serialNumber } = params;
        const { status, details } = await request.json();

        if (!status || !details) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }

        await updateServiceRequestItemStatus(id, serialNumber, token.firmId, token.id, status, details);

        return NextResponse.json({ message: "Item status updated successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee']);