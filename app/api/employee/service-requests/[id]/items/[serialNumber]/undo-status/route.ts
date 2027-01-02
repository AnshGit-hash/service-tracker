import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { undoLastStatusChange } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, optionalString, readJsonObject } from "@/lib/security/validation";

/**
 * Takes back the unit's last status change (Undo), or reopens a unit that is closed, replaced or rejected (Reopen,
 * firm admin only). The reason is required and stays in the history. `expectedStatus` is the status the user saw: when
 * the unit is no longer in it nothing is undone.
 */
const postHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string; serialNumber: string }> }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id, serialNumber } = await context.params;
        const body = await readJsonObject(request);
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        if (!reason) throw new HttpError("Give the reason for undoing this status.", 400);
        if (reason.length > 500) throw new HttpError("The reason is too long. Keep it under 500 characters.", 400);

        const expectedStatus = optionalString(body.expectedStatus, "expectedStatus", 40);
        const result = await undoLastStatusChange(id, serialNumber, token.firmId, { id: token.id, role: token.role }, reason, undefined, expectedStatus);
        return NextResponse.json({ message: result.reopened ? "Unit reopened." : "Status undone.", ...result });
    } catch (err) {
        return errorResponse(err, "The status could not be undone.");
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');
