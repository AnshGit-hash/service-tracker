import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateOnSiteRequestDetails } from "@/lib/services/onSiteRequest.service";

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        await updateOnSiteRequestDetails(params.id, token, body);

        return NextResponse.json({
            success: true,
            message: "On-site request updated successfully.",
        });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin", "employee", "branchManager"], 'on-site');
