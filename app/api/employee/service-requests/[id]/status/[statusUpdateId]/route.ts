import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Verifies the JWT token from the request cookies to authenticate the user.
 * @param {NextRequest} request - The incoming Next.js API request.
 * @returns {Promise<{decodedToken: any | null, error: NextResponse | null}>} - The decoded token or an error response.
 */
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee'&& decodedToken.role !== 'dealer')) {
        return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
    }
    if (!decodedToken.firmId || !decodedToken.id) {
        return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing from your profile." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}

/**
 * PUT handler to edit the details of a specific status update within a service request.
 */
export async function PUT(request: NextRequest, context: { params: { id: string, statusUpdateId: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id: serviceId, statusUpdateId } = context.params;
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    // **FIX**: Validate the statusUpdateId to prevent the BSONError crash.
    if (!statusUpdateId || !ObjectId.isValid(statusUpdateId)) {
        return NextResponse.json({ error: "Invalid or missing Status Update ID." }, { status: 400 });
    }

    try {
        const body = await request.json();
        const { details } = body;

        if (!details || typeof details !== 'object') {
            return NextResponse.json({ error: "Update details are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection('serviceRequests');

        // This query is now safe because statusUpdateId has been validated.
        const updateResult = await serviceRequestCollection.updateOne(
            {
                _id: new ObjectId(serviceId),
                firmId: new ObjectId(firmId as string),
                "statusUpdates._id": new ObjectId(statusUpdateId)
            },
            {
                $set: {
                    "statusUpdates.$.details": details,
                    "statusUpdates.$.editedAt": new Date(),
                    "statusUpdates.$.editedByUserId": new ObjectId(userId as string),
                }
            }
        );

        if (updateResult.matchedCount === 0) {
            return NextResponse.json({ error: "Service request or status update not found, or you do not have permission to edit it." }, { status: 404 });
        }
        if (updateResult.modifiedCount === 0) {
            return NextResponse.json({ message: "No changes were made to the status details." }, { status: 200 });
        }

        return NextResponse.json({ message: "Status update edited successfully." });

    } catch (err) {
        console.error("Failed to edit status update:", err);
        // Add a general catch for any other potential errors
        if (err instanceof Error && err.name === 'BSONError') {
             return NextResponse.json({ error: "An invalid ID format was encountered during the update." }, { status: 400 });
        }
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
