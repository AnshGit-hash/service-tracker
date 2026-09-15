import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { closeOnSiteRequest } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();

        if (!body.otp && token.role !== "firmAdmin") {
            return NextResponse.json({ error: "OTP is required to close the request." }, { status: 400 });
        }

        const result = await closeOnSiteRequest(params.id, token, {
            otp: body.otp,
            faultyParts: body.faultyParts,
            replacedParts: body.replacedParts,
            serviceCharge: body.serviceCharge ? Number(body.serviceCharge) : 0,
            resolutionSummary: body.resolutionSummary,
            followUpRequired: Boolean(body.followUpRequired),
            followUpNotes: body.followUpNotes,
        });

        return NextResponse.json({
            success: true,
            message: "Request closed successfully.",
            fsrUrl: result.fsrUrl,
            notificationSent: result.notificationSent,
            notificationReason: result.notificationReason,
        });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'on-site');
