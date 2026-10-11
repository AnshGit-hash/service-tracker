import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { correctClosedOnSiteRequest } from "@/lib/services/onSiteRequest.service";

/** A firm admin corrects only the serial number and/or purchase date of a closed ticket, with a reason. */
export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const result = await correctClosedOnSiteRequest(params.id, token, body);
        return NextResponse.json({ success: true, message: "Closed ticket corrected.", ...result });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ["firmAdmin"]);
