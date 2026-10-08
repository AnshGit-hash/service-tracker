import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { assignEngineerToOnSiteRequest } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();

        if (!body.engineerId) {
            return NextResponse.json({ error: "Engineer ID is required." }, { status: 400 });
        }

        const result = await assignEngineerToOnSiteRequest(
            params.id,
            token,
            body.engineerId,
            body.expectedVisitAt,
            body.assignmentNotes
        );

        return NextResponse.json({
            success: true,
            message: "Engineer assigned successfully.",
            customerNotified: result.customerNotified,
            engineerNotified: result.engineerNotified,
            notificationSent: result.notificationSent,
            notificationReason: result.notificationReason,
        });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ['firmAdmin', 'employee', 'branchManager'], 'on-site');
