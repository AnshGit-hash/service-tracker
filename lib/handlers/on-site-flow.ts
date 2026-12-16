import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { NextResponse } from "next/server";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";

/**
 * The JSON error for a failed on-site action. A problem the caller can fix keeps its own status
 * (400 bad input / wrong state, 403 not allowed, 404 not found, 502 WhatsApp failed); a malformed id is a 400;
 * anything else is a 500 with a generic message. Never a 5xx for a routine rejection, because the mobile app's
 * offline queue retries 5xx forever.
 */
export function onSiteErrorResponse(error: any) {
    if (isEntitlementError(error)) return NextResponse.json(error.toBody(), { status: error.status });
    if (error instanceof HttpError) return errorResponse(error);
    if (error instanceof OnSiteFlowError) return NextResponse.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, { status: error.status });
    if (error?.name === "BSONError") return NextResponse.json({ error: "That id is not valid." }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    console.error("On-site flow failed:", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

/** Runs an on-site flow action: its outcome is the JSON body, a problem the caller can fix keeps its 4xx status, anything else is a 500. */
export async function onSiteFlow(action: () => Promise<unknown>, status = 200) {
    try {
        const result = await action();
        return NextResponse.json({ success: true, ...(result && typeof result === "object" ? result : {}) }, { status });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}
