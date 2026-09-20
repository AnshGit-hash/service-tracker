import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { checkInOnSiteRequest } from "@/lib/services/onSiteRequest.service";

/**
 * Engineer arrives and starts work. Body: { photos: [{ kind: 'serial'|'product'|'issue'|'other', url }], notes? }
 * The photos must already be uploaded via POST /api/upload with type "onsite".
 * Serial number, product and issue photos are required.
 */
export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        await checkInOnSiteRequest(params.id, token, { photos: body.photos, notes: body.notes });
        return NextResponse.json({ success: true, message: "Checked in. Work has started." });
    } catch (error: any) {
        const message = error?.message || "Could not check in.";
        // Validation problems are the caller's to fix; only real failures are 500s.
        const isClientError = /photo|already|Only the assigned|can't be started|not assigned|not found|access denied/i.test(message);
        return NextResponse.json({ error: message }, { status: isClientError ? 400 : 500 });
    }
}, ["engineer"], "on-site");
