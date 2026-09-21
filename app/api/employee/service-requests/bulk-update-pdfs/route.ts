import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { bulkUpdatePdfsForContact } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { contactId, currentServiceId } = await request.json();
        if (!contactId || !currentServiceId) {
            return NextResponse.json({ error: "Contact ID and current Service ID are required." }, { status: 400 });
        }

        const updatedCount = await bulkUpdatePdfsForContact({ contactId, firmId: token.firmId, currentServiceId });

        return NextResponse.json({ message: `Successfully updated PDFs for ${updatedCount} other service requests.` });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to bulk update PDFs:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');