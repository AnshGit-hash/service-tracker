import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { findOpenDuplicates } from "@/lib/services/onSiteRequest.service";

/** Open tickets for the same phone or serial number, shown as a warning while a new ticket is being typed. */
export const GET = withAuth(async (request, token) => {
    try {
        const url = new URL(request.url);
        const duplicates = await findOpenDuplicates(token, {
            phone: url.searchParams.get("phone") ?? "",
            serial: url.searchParams.get("serial") ?? "",
            excludeId: url.searchParams.get("excludeId") ?? "",
        });
        return NextResponse.json({ duplicates });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ["firmAdmin", "employee", "engineer", "branchManager"], "on-site");
