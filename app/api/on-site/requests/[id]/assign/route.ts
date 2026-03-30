import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { notifyEngineerAssigned, notifyEngineerAssignmentDetails } from "@/lib/whatsapp-utils";
import { assignEngineerToOnSiteRequest } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();

        if (!body.engineerId) {
            return NextResponse.json({ error: "Engineer ID is required." }, { status: 400 });
        }

        const { engineer, request: onSiteRequest, expectedVisitAt } = await assignEngineerToOnSiteRequest(
            params.id,
            token,
            body.engineerId,
            body.expectedVisitAt,
            body.assignmentNotes
        );

        await notifyEngineerAssigned(
            onSiteRequest.customerDetails.phone,
            onSiteRequest.customerDetails.name,
            engineer.name,
            engineer.phone,
            onSiteRequest.ticketId
        );

        try {
            await notifyEngineerAssignmentDetails(
                engineer.phone,
                engineer.name,
                onSiteRequest.customerDetails.name,
                onSiteRequest.ticketId,
                onSiteRequest.customerDetails.address,
                expectedVisitAt ? expectedVisitAt.toISOString() : null
            );
        } catch (notificationError) {
            console.error("Engineer assignment notification failed:", notificationError);
        }

        return NextResponse.json({ success: true, message: "Engineer assigned successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);
