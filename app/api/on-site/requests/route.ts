import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createOnSiteRequest, getOnSiteRequests } from "@/lib/services/onSiteRequest.service";

// GET: Fetch requests
export const GET = withAuth(async (request, token) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm ID not found in token." }, { status: 400 });
        }

        // If user is an Engineer, only show their assigned tasks
        const engineerId = token.role === 'engineer' ? token.id : undefined;

        const requests = await getOnSiteRequests(token.firmId, engineerId);
        return NextResponse.json(requests);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'engineer']);

// POST: Create new request (Operators only)
export const POST = withAuth(async (request, token) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm ID not found in token." }, { status: 400 });
        }
        const body = await request.json();
        const newRequest = await createOnSiteRequest(body, token.firmId, token.id);
        return NextResponse.json(newRequest, { status: 201 });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);