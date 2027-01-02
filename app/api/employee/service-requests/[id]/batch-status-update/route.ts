// app/api/employee/service-requests/[id]/batch-status-update/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { batchUpdateServiceRequestItemStatus, checkServiceRequestStatusChanges } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { asString, optionalString, readJsonObject } from "@/lib/security/validation";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;

        const body = await readJsonObject(request);
        const { updates } = body;
        const otp = optionalString(body.otp, "OTP", 12);

        if (!Array.isArray(updates) || updates.length === 0) {
            return NextResponse.json({ error: "An array of updates is required." }, { status: 400 });
        }
        const wellFormed = updates.every(
            (u) => u && typeof u === "object" && asString(u.serialNumber, 120) !== null && asString(u.newStatus, 40) !== null && u.details && typeof u.details === "object" && !Array.isArray(u.details)
        );
        if (!wellFormed) {
            return NextResponse.json({ error: "Each update needs a serialNumber, newStatus and details." }, { status: 400 });
        }

        // The forms ask first, before an OTP goes to the customer, whether the changes would be accepted.
        if (body.checkOnly === true) {
            const result = await checkServiceRequestStatusChanges(id, token.firmId, updates);
            return NextResponse.json({ ok: true, ...result });
        }

        await batchUpdateServiceRequestItemStatus(id, token.firmId, token.id, updates, otp);

        return NextResponse.json({ message: "Batch status update successful." });

    } catch (err) {
        // A wrong or expired OTP is a 400 (a mistyped code), never a 401, which the apps read as "session expired".
        return errorResponse(err, "An unknown error occurred", { exposeUnexpectedMessage: true });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'service-requests');
