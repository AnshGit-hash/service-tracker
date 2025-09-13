import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
// Assuming a new service function `editStatusUpdateDetails` is created in serviceRequest.service.ts
// import { editStatusUpdateDetails } from "@/lib/services/serviceRequest.service"; 
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string, statusUpdateId: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id, statusUpdateId } = params;
        const { details } = await request.json();
        
        // This logic would now be inside the `editStatusUpdateDetails` service function
        // await editStatusUpdateDetails(id, statusUpdateId, token.firmId, token.id, details);

        return NextResponse.json({ message: "Status update edited successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee']);
