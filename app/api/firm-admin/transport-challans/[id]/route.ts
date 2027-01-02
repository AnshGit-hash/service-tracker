import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateTransportChallan, deleteTransportChallan } from "@/lib/services/transportChallan.service";
import { DecodedToken } from "@/lib/models/user.model";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { generateTransportChallan } from "@/lib/pdf-utils";
import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { isFirmAdminRole } from "@/lib/auth/roles";

const putHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string }> }) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const { id } = await context.params;
        const body = await request.json();
        const { db } = await connectToDatabase();

        const existing = await db.collection("transportChallans").findOne({
            _id: new ObjectId(id),
            firmId: new ObjectId(token.firmId),
        });
        if (!existing) return NextResponse.json({ error: "Challan not found." }, { status: 404 });

        // Employees can only change items while challan is still open.
        // Firm admin can edit item list even after send.
        if (Array.isArray(body.items) && existing.status !== "open" && !isFirmAdminRole(token.role)) {
            return NextResponse.json(
                { error: "Only firm admin can edit challan items after it has been sent." },
                { status: 403 }
            );
        }

        // 1. Update the database record
        await updateTransportChallan(id, token.firmId, body, token.id);

        // 2. REGENERATE PDF LOGIC
        // Step A: Fetch the updated challan and the firm details (Parallel)
        const [updatedChallan, firm] = await Promise.all([
            db.collection("transportChallans").findOne({ _id: new ObjectId(id) }),
            db.collection("firms").findOne({ _id: new ObjectId(token.firmId) })
        ]);

        if (!updatedChallan) throw new Error("Challan not found after update.");

        // Step B: Now that we have the challan, we can safely get the Service Center ID
        const receiver = await db.collection("service_contacts").findOne({ _id: new ObjectId(updatedChallan.serviceCenterId) })
            || await db.collection("contacts").findOne({ _id: new ObjectId(updatedChallan.serviceCenterId), type: "service_center" });

        if (firm && receiver) {
            let signatoryName = updatedChallan.createdByName || token.name || "Admin";
            if (!updatedChallan.createdByName && updatedChallan.createdByUserId) {
                const creator = await db.collection("users").findOne(
                    { _id: new ObjectId(updatedChallan.createdByUserId) },
                    { projection: { name: 1 } }
                );
                if (creator?.name) signatoryName = creator.name;
            }
            // Generate the new PDF
            const pdfUrl = await generateTransportChallan(firm, receiver, updatedChallan, signatoryName);

            // Save the new PDF URL
            await db.collection("transportChallans").updateOne(
                { _id: new ObjectId(id) },
                { $set: { pdfUrl, updatedAt: new Date() } }
            );
        }

        return NextResponse.json({ message: "Challan updated and PDF regenerated successfully." });
    } catch (err) {
        if (err instanceof HttpError) return errorResponse(err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const deleteHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string }> }) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const { id } = await context.params;
        await deleteTransportChallan(id, token.firmId, token.id);
        return NextResponse.json({ message: "Challan deleted successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'transport-challans');
export const DELETE = withAuth(deleteHandler, ['firmAdmin', 'employee'], 'transport-challans');
