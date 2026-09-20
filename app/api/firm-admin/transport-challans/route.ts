import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createTransportChallan, getTransportChallans } from "@/lib/services/transportChallan.service";
import { DecodedToken } from "@/lib/models/user.model";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { generateTransportChallan } from "@/lib/pdf-utils";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const challans = await getTransportChallans(token.firmId);
        return NextResponse.json(challans);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const body = await request.json();
        
        // 1. Create DB Record
        const newChallan: any = await createTransportChallan(body, token.firmId, token.id, token.name);
        
        // 2. Generate PDF Immediately
        try {
            const { db } = await connectToDatabase();
            const firm = await db.collection("firms").findOne({ _id: new ObjectId(token.firmId) });
            const serviceCenter = await db.collection("service_contacts").findOne({ _id: new ObjectId(body.serviceCenterId) })
                || await db.collection("contacts").findOne({ _id: new ObjectId(body.serviceCenterId), type: "service_center" });
            
        if (firm && serviceCenter) {
                const signatoryName =
                    newChallan.createdByName || token.name || "Admin";
                const pdfUrl = await generateTransportChallan(firm, serviceCenter, newChallan, signatoryName);
                
                // Update the just-created challan with the PDF URL
                await db.collection("transportChallans").updateOne(
                    { _id: newChallan._id },
                    { $set: { pdfUrl } }
                );
                newChallan.pdfUrl = pdfUrl; // Return it to UI
            }
        } catch (pdfError) {
            console.error("PDF Auto-generation failed (can be regenerated later):", pdfError);
            // We don't fail the request if PDF fails, user can click "Regenerate" later
        }

        return NextResponse.json(newChallan, { status: 201 });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'transport-challans');
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'transport-challans');
