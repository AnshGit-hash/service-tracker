import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getOnSiteCreateOptions } from "@/lib/services/onSiteRequest.service";

/** The lists the new-ticket form offers (service types, priorities, issue categories, time slots) and whether WhatsApp is on. */
export const GET = withAuth(async (_request, token) => {
    try {
        return NextResponse.json(await getOnSiteCreateOptions(token));
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin", "employee", "engineer", "branchManager"], "on-site");
