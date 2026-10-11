import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { HttpError, readJsonObject, requireString } from "@/lib/security/validation";
import { correct, getAnchorView } from "@/lib/services/serialAnchor.service";

/**
 * A firm admin corrects the purchase date of a serial (the chain root) with a reason of 10 to 300 characters.
 * Every unit of the chain follows; open jobs get the new date, closed jobs keep theirs. Audited.
 *   { serial, purchaseDate: "YYYY-MM-DD", reason, expectedVersion? }
 * Errors: 400 bad body; 422 REASON_REQUIRED | DATE_INVALID | CORRECT_ROOT_SERIAL {rootSerial} | PLACEHOLDER_SERIAL;
 * 404 ANCHOR_NOT_FOUND; 409 VERSION_CONFLICT | ANCHOR_MODE_OFF | ANCHOR_MODE_NOT_ON (a correction is only allowed in mode on).
 */
export const POST = withAuth(async (request, token) => {
    try {
        if (!token.firmId || !token.id) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const body = await readJsonObject(request);
        const serial = requireString(body.serial, "serial", 120);
        const expected = body.expectedVersion;
        if (expected !== undefined && expected !== null && !Number.isInteger(expected)) {
            throw new HttpError("expectedVersion must be a whole number.", 400);
        }
        const done = await correct({
            firmId: token.firmId,
            serial,
            purchaseDate: body.purchaseDate,
            reason: body.reason,
            actor: { id: token.id, name: token.name },
            expectedVersion: expected as number | null | undefined,
        });
        const anchor = await getAnchorView(token.firmId, serial, { role: token.role });
        return NextResponse.json({
            success: true,
            anchor,
            correction: {
                serial: done.serial,
                previousDate: done.previousDate ? done.previousDate.toISOString().slice(0, 10) : null,
                newDate: done.newDate.toISOString().slice(0, 10),
                affectedSerials: done.affectedSerials,
            },
        });
    } catch (error) {
        return errorResponse(error);
    }
}, ["firmAdmin"]);
