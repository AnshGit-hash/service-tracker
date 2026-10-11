import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { scopedFirmId } from "@/lib/security/firm-scope";
import { HttpError, optionalString, readJsonObject, requireString } from "@/lib/security/validation";
import { getAnchorView, reviewGrandfathered } from "@/lib/services/serialAnchor.service";

/**
 * "Keep longer cover": the admin confirms that a serial keeps the date from before the switch (D18). No date changes; the
 * review is recorded in the anchor's history.
 *   { serial, note?, expectedVersion?, firmId? (master admin only) }
 * Errors: 404 ANCHOR_NOT_FOUND; 409 VERSION_CONFLICT | ANCHOR_MODE_OFF; 422 NOT_GRANDFATHERED.
 * "Use the first-registration date" is the normal correction (POST .../correct).
 */
export const POST = withAuth(async (request, token) => {
    try {
        const body = await readJsonObject(request);
        const firmId = scopedFirmId(token, body.firmId);
        const serial = requireString(body.serial, "serial", 120);
        const expected = body.expectedVersion;
        if (expected !== undefined && expected !== null && !Number.isInteger(expected)) {
            throw new HttpError("expectedVersion must be a whole number.", 400);
        }
        const done = await reviewGrandfathered({
            firmId,
            serial,
            note: optionalString(body.note, "note", 300),
            expectedVersion: expected as number | null | undefined,
            actor: { id: token.id, name: token.name },
        });
        const anchor = await getAnchorView(firmId, serial, { role: token.role });
        return NextResponse.json({ success: true, anchor, version: done.version });
    } catch (error) {
        return errorResponse(error);
    }
}, ["firmAdmin", "masterAdmin"]);
