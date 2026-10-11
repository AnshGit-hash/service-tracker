import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { linkSerialRename, updateServiceRequestItemStatus } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { errorResponse } from "@/lib/security/http";
import { asString, HttpError, optionalString, readJsonObject, requireObjectId } from "@/lib/security/validation";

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

        // Extract new fields for receiving logic
        const body = await readJsonObject(request);
        const { details, replacementDetails } = body;

        const status = asString(body.status, 40);
        if (!status || details === null || typeof details !== "object" || Array.isArray(details)) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }
        const otp = optionalString(body.otp, "OTP", 12);
        const challanId = body.challanId ? requireObjectId(body.challanId, "challanId") : null;
        const repairCost = parseRepairCost(body.repairCost);
        const newSerial = replacementDetails && typeof replacementDetails === "object"
            ? optionalString((replacementDetails as Record<string, unknown>).newSerial, "New serial number", 120)
            : undefined;

        // 1. Standard Status Update (Reusing Service)
        await updateServiceRequestItemStatus(id, serialNumber, token.firmId, token.id, status as any, details as Record<string, any>, otp);

        const { db } = await connectToDatabase();

        // 2. Extra Logic: Update Challan to mark item as Received. Scoped to the caller's own firm: a challan id
        // from another firm must not be writable just because a serial number lines up.
        if (challanId) {
            await db.collection("transportChallans").updateOne(
                { _id: challanId, firmId: new ObjectId(token.firmId), "items.serialNumber": serialNumber },
                { $set: { "items.$.received": true, "items.$.receivedAt": new Date() } }
            );
        }

        // 3. Extra Logic: Apply Cost or Replacement to Service Request
        if (repairCost !== undefined || newSerial) {
            const updateFields: any = {};

            if (repairCost !== undefined) {
                updateFields["servicedProducts.$[].items.$[item].serviceCharge"] = repairCost;
            }

            if (newSerial) {
                // The unit is now the new serial: the purchase-date anchors follow (it replaces the old one).
                // Update the serial number in the main record if replaced
                updateFields["servicedProducts.$[].items.$[item].serialNumber"] = newSerial;

                // Note: We might also want to update the history note to reflect this change explicitly
                // but 'updateServiceRequestItemStatus' has likely already logged the 'replaced' action via 'details'.
            }

            if (Object.keys(updateFields).length > 0) {
                const before = newSerial ? await db.collection<any>("serviceRequests").findOne({ _id: new ObjectId(id), firmId: new ObjectId(token.firmId) }) : null;
                await db.collection("serviceRequests").updateOne(
                    { _id: new ObjectId(id), firmId: new ObjectId(token.firmId), "servicedProducts.items.serialNumber": serialNumber },
                    { $set: updateFields },
                    { arrayFilters: [{ "item.serialNumber": serialNumber }] }
                );
                if (before && newSerial) await linkSerialRename(before, serialNumber, newSerial, token.firmId, token.id);
            }
        }

        return NextResponse.json({ message: "Item status and details updated successfully." });

    } catch (err) {
        // A wrong or expired OTP is a 400 (a mistyped code), never a 401, which the apps read as "session expired".
        return errorResponse(err, "An unknown error occurred", { exposeUnexpectedMessage: true });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'service-requests');
export const PATCH = PUT;
