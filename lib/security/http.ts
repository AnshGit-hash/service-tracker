import { isEntitlementError } from "@/lib/entitlements/errors";
import { NextResponse } from "next/server";
import { HttpError } from "@/lib/security/validation";

/**
 * Turns an error into the standard `{ error }` JSON response. Known HttpErrors keep their status
 * (and a Retry-After header for 429s); a malformed id or body is a 400; anything else is logged and answered with a 500.
 */
export function errorResponse(
    error: unknown,
    fallbackMessage = "Something went wrong. Please try again.",
    options: { exposeUnexpectedMessage?: boolean } = {}
) {
    if (isEntitlementError(error)) return NextResponse.json(error.toBody(), { status: error.status });
    if (error instanceof HttpError) {
        const headers: Record<string, string> = {};
        const retry = error.extra.retryAfterSeconds;
        if (typeof retry === "number") headers["Retry-After"] = String(retry);
        return NextResponse.json({ error: error.message, ...error.extra }, { status: error.status, headers });
    }
    if ((error as { name?: string } | null)?.name === "BSONError") {
        return NextResponse.json({ error: "That id is not valid." }, { status: 400 });
    }
    if (error instanceof SyntaxError) {
        return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    console.error("Request failed:", error);
    // Some legacy flows show the server's message in the app; only they opt in. Driver errors (Mongo, BSON) are subclasses
    // of Error and never leave the server, since they can carry key values.
    const message = options.exposeUnexpectedMessage && error instanceof Error && error.constructor === Error && error.message ? error.message : fallbackMessage;
    return NextResponse.json({ error: message }, { status: 500 });
}
