import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateServiceCenterItemStatus } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { asString, HttpError, readJsonObject, requireString } from "@/lib/security/validation";
import type { ServiceStatus } from "@/lib/models/serviceRequest.model";

/** Free-text details from the service center: strings only, each capped, so nothing structured is stored in the RMA. */
function cleanDetails(value: unknown): Record<string, string> {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new HttpError("Status and details are required.", 400);
    }
    const cleaned: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        const text = asString(raw, 1000);
        if (text !== null && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key) && key !== "item" && key !== "to") cleaned[key] = text;
    }
    return cleaned;
}

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string, serialNumber: string } }) => {
    try {
        const body = await readJsonObject(request);
        const status = requireString(body.status, "Status", 40);
        if (!/^[a-z_]+$/.test(status)) throw new HttpError("Status is invalid.", 400);
        const details = cleanDetails(body.details);

        await updateServiceCenterItemStatus(
            requireString(params.id, "Request id", 24),
            requireString(params.serialNumber, "Serial number", 120),
            token.id,
            status as ServiceStatus,
            details
        );

        return NextResponse.json({ message: "Item status updated successfully." });

    } catch (err) {
        return errorResponse(err);
    }
};

export const PUT = withAuth(putHandler, ['service-center']);
