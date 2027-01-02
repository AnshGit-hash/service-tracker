import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getServiceRequestById } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, asString, readJsonObject } from "@/lib/security/validation";
import { normalizeSerial } from "@/lib/utils";
import { unitBillAnswer, type UnitBillRequest } from "@/lib/utils/unit-bill";

const MAX_WAITING = 500;

const isPlainObject = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads the request, or throws what is wrong with it. */
function readRequest(body: Record<string, any>): UnitBillRequest {
    const serialNumber = asString(body.serialNumber, 120);
    if (!serialNumber) throw new HttpError("A serialNumber is required.", 400);

    const { entry } = body;
    if (entry !== undefined && entry !== null) {
        if (!isPlainObject(entry) || !isPlainObject(entry.details) || (entry.status !== "closed" && entry.status !== "same_day_replacement")) {
            throw new HttpError("The entry needs details and the status closed or same_day_replacement.", 400);
        }
    }

    const waiting = body.waiting ?? [];
    const wellFormed = Array.isArray(waiting) && waiting.length <= MAX_WAITING && waiting.every(
        (change) => isPlainObject(change) && asString(change.serialNumber, 120) !== null && asString(change.newStatus, 40) !== null && isPlainObject(change.details)
    );
    if (!wellFormed) throw new HttpError("Each waiting change needs a serialNumber, newStatus and details.", 400);

    return {
        serialNumber,
        ...(entry ? { entry: { status: entry.status, details: entry.details } } : {}),
        waiting,
        ...(typeof body.withoutEntryId === "string" && body.withoutEntryId ? { withoutEntryId: body.withoutEntryId } : {}),
    };
}

/**
 * The bill of one unit as it would be with what is being typed in a closing form. Nothing is saved.
 * The mobile app shows it, so the amounts are worked out only here and never a second time in the app.
 */
const postHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string }> }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = await context.params;
        const asked = readRequest(await readJsonObject(request));
        const service = await getServiceRequestById(id, token.firmId);
        if (!service) throw new HttpError("Service request not found or access denied.", 404);

        const target = normalizeSerial(asked.serialNumber);
        const units: any[] = (service.servicedProducts || []).flatMap((product: any) => product.items || []);
        if (!units.some((unit) => normalizeSerial(unit.serialNumber) === target)) throw new HttpError(`${asked.serialNumber} is not on this service request.`, 404);

        try {
            return NextResponse.json(unitBillAnswer(service, asked));
        } catch (err) {
            // A value inside the details that cannot even be read as text.
            if (err instanceof TypeError) throw new HttpError("The details could not be read.", 400);
            throw err;
        }
    } catch (err) {
        return errorResponse(err, "The bill could not be worked out.");
    }
};

export const POST = withAuth(postHandler, ["firmAdmin", "employee"], "service-requests");
