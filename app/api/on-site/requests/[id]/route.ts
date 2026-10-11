import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { updateOnSiteRequestDetails } from "@/lib/services/onSiteRequest.service";

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const result = await updateOnSiteRequestDetails(params.id, token, body);

        return NextResponse.json({
            success: true,
            message: "On-site request updated successfully.",
            purchaseDate: result.purchaseDate,
            purchaseDateSource: result.purchaseDateSource,
            locked: result.locked,
        });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ["firmAdmin", "employee", "branchManager"], 'on-site');
