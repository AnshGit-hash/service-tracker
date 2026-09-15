import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { editStatusUpdateDetails } from "@/lib/services/serviceRequest.service"; 
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (
    request: NextRequest,
    token: DecodedToken,
    context: { params: Promise<{ id: string; statusUpdateId: string }> }
) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id, statusUpdateId } = await context.params;
        const { details } = await request.json();
        
        await editStatusUpdateDetails(id, statusUpdateId, token.firmId, token.id, details);

        return NextResponse.json({
            message: "Status update edited successfully. Delivery challan regenerated when applicable.",
        });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'service-requests');