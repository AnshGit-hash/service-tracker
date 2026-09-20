import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateServiceRequestItemStatus } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

const putHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string, serialNumber: string }> }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id, serialNumber } = await context.params;

        // Extract new fields for receiving logic
        const { status, details, otp, repairCost, replacementDetails, challanId } = await request.json();

        if (!status || !details) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }

        // 1. Standard Status Update (Reusing Service)
        await updateServiceRequestItemStatus(id, serialNumber, token.firmId, token.id, status, details, otp);

        const { db } = await connectToDatabase();

        // 2. Extra Logic: Update Challan to mark item as Received
        if (challanId) {
            await db.collection("transportChallans").updateOne(
                { _id: new ObjectId(challanId), "items.serialNumber": serialNumber },
                { $set: { "items.$.received": true, "items.$.receivedAt": new Date() } }
            );
        }

        // 3. Extra Logic: Apply Cost or Replacement to Service Request
        if (repairCost || replacementDetails) {
            const updateFields: any = {};

            if (repairCost) {
                updateFields["servicedProducts.$[].items.$[item].serviceCharge"] = repairCost;
            }

            if (replacementDetails?.newSerial) {
                // Update the serial number in the main record if replaced
                updateFields["servicedProducts.$[].items.$[item].serialNumber"] = replacementDetails.newSerial;

                // Note: We might also want to update the history note to reflect this change explicitly
                // but 'updateServiceRequestItemStatus' has likely already logged the 'replaced' action via 'details'.
            }

            if (Object.keys(updateFields).length > 0) {
                await db.collection("serviceRequests").updateOne(
                    { _id: new ObjectId(id), "servicedProducts.items.serialNumber": serialNumber },
                    { $set: updateFields },
                    { arrayFilters: [{ "item.serialNumber": serialNumber }] }
                );
            }
        }

        return NextResponse.json({ message: "Item status and details updated successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        if (errorMessage.includes("OTP") || errorMessage.includes("otp")) {
            return NextResponse.json({ error: errorMessage }, { status: 401 });
        }
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'service-requests');
export const PATCH = PUT;