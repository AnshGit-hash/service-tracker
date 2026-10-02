import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { closeOnSiteRequest } from "@/lib/services/onSiteRequest.service";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";

/**
 * Closes a job. Body: { otp, resolutionSummary?, damagedItems?: [{ name, note? }], faultyParts?, replacedParts?,
 * serviceCharge? (only when no part was needed), payment?: { mode: 'cash'|'online', amountCollected, reference?, screenshotUrl?, notes? },
 * followUpRequired?, followUpNotes? }. What is due is worked out on the server; engineers must record the payment when something is due.
 */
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
            serviceCharge: body.serviceCharge,
            damagedItems: body.damagedItems,
            payment: body.payment,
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
        return NextResponse.json({ error: error.message }, { status: error instanceof OnSiteFlowError ? 400 : 500 });
    }
}, ['engineer', 'firmAdmin', 'employee', 'branchManager'], 'on-site');
