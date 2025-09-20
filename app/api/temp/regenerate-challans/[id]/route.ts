import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { regenerateDeliveryChallanForTerminalItems } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const result = await regenerateDeliveryChallanForTerminalItems(id, token.firmId);

        if (result) {
            return NextResponse.json({ message: "Delivery challan has been successfully regenerated." });
        } else {
            return NextResponse.json({ message: "No items in terminal status found; challan not regenerated." });
        }
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to regenerate delivery challan:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

// This is a utility route, restricted to firm admins and employees.
export const POST = withAuth(postHandler, ['firmAdmin', 'employee']);