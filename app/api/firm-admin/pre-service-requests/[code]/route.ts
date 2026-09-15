import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { getPreServiceRequestByCode } from "@/lib/services/preServiceRequest.service";

const getHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { code: string } }) => {
    try {
        const { code } = params;
        
        // Ensure firmId is present (security check)
        if (!token.firmId) {
             return NextResponse.json({ error: "Unauthorized: Firm context missing." }, { status: 403 });
        }

        const requestDetails = await getPreServiceRequestByCode(code, token.firmId);

        if (!requestDetails) {
            return NextResponse.json({ error: "Invalid Pre-RMA code or expired." }, { status: 404 });
        }

        return NextResponse.json(requestDetails);

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

// Firm Admins and Employees can fetch these
export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'service-requests');