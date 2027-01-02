import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { applyItemExtras, checkItemExtras, updateServiceRequestItemStatus } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { asString, HttpError, optionalString, readJsonObject } from "@/lib/security/validation";

/** A repair cost must be a finite, non-negative amount; 0 / missing means "no cost recorded". */
function parseRepairCost(value: unknown): number | undefined {
    if (value === undefined || value === null || value === "" || value === 0) return undefined;
    const amount = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (!Number.isFinite(amount) || amount < 0) throw new HttpError("Repair cost must be a non-negative number.", 400);
    return amount;
}

const putHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string, serialNumber: string }> }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id, serialNumber } = await context.params;

        const body = await readJsonObject(request);
        const { details, replacementDetails } = body;

        const status = asString(body.status, 40);
        if (!status || details === null || typeof details !== "object" || Array.isArray(details)) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }
        const otp = optionalString(body.otp, "OTP", 12);
        const repairCost = parseRepairCost(body.repairCost);
        const newSerial = replacementDetails && typeof replacementDetails === "object"
            ? optionalString((replacementDetails as Record<string, unknown>).newSerial, "New serial number", 120)
            : undefined;

        // A transport challan line is received on the challan only (that also closes its trip), never from here.

        // 1. The extras (a repair cost, a corrected serial) are checked before anything is saved, so a refusal
        // leaves the status alone too. A call that carries them for a unit that stays in its status changes no
        // status, so it records none.
        const extras = { repairCost, newSerial: newSerial || undefined };
        const hasExtras = extras.repairCost !== undefined || !!extras.newSerial;
        const onlyExtras = hasExtras ? (await checkItemExtras(id, serialNumber, token.firmId, status, extras)).onlyExtras : false;

        // 2. Standard Status Update (Reusing Service).
        if (!onlyExtras) {
            await updateServiceRequestItemStatus(id, serialNumber, token.firmId, token.id, status as any, details as Record<string, any>, otp);
        }

        // 3. Apply Cost or Replacement to Service Request
        if (hasExtras) await applyItemExtras(id, serialNumber, token.firmId, token.id, extras);

        return NextResponse.json({ message: "Item status and details updated successfully." });

    } catch (err) {
        // A wrong or expired OTP is a 400 (a mistyped code), never a 401, which the apps read as "session expired".
        return errorResponse(err, "An unknown error occurred", { exposeUnexpectedMessage: true });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'service-requests');
export const PATCH = PUT;
