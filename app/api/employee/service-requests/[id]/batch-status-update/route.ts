import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { batchUpdateServiceRequestItemStatus } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const updates = await request.json();

        if (!Array.isArray(updates) || updates.length === 0) {
            return NextResponse.json({ error: "An array of updates is required." }, { status: 400 });
        }

        await batchUpdateServiceRequestItemStatus(id, token.firmId, token.id, updates);

        return NextResponse.json({ message: "Batch status update successful." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee']);