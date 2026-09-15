import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { generateTransportChallan } from "@/lib/pdf-utils";

// This handler manually triggers PDF generation for a challan
const postHandler = async (request: NextRequest, token: DecodedToken, context: { params: Promise<{ id: string }> }) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm info missing" }, { status: 403 });
        const { id } = await context.params;
        const { db } = await connectToDatabase();

        // 1. Fetch Challan
        const challan = await db.collection("transportChallans").findOne({ 
            _id: new ObjectId(id),
            firmId: new ObjectId(token.firmId)
        });
        if (!challan) return NextResponse.json({ error: "Challan not found" }, { status: 404 });

        // 2. Fetch Firm Details (Sender)
        const firm = await db.collection("firms").findOne({ _id: new ObjectId(token.firmId) });
        
        // 3. Fetch Service Center Details (Receiver)
        const serviceCenter = await db.collection("service_contacts").findOne({ _id: new ObjectId(challan.serviceCenterId) })
            || await db.collection("contacts").findOne({ _id: new ObjectId(challan.serviceCenterId), type: "service_center" });

        if (!firm || !serviceCenter) return NextResponse.json({ error: "Firm or Service Center details missing" }, { status: 400 });

        // Prefer original challan creator for authorized signatory
        let signatoryName = challan.createdByName || token.name || "Admin";
        if (!challan.createdByName && challan.createdByUserId) {
            const creator = await db.collection("users").findOne(
                { _id: new ObjectId(challan.createdByUserId) },
                { projection: { name: 1 } }
            );
            if (creator?.name) signatoryName = creator.name;
        }

        // 4. Generate PDF
        // Note: generateTransportChallan returns a URL after uploading to your storage (MinIO)
        const pdfUrl = await generateTransportChallan(firm, serviceCenter, challan, signatoryName);

        // 5. Update Record
        await db.collection("transportChallans").updateOne(
            { _id: new ObjectId(id) },
            { $set: { pdfUrl, updatedAt: new Date() } }
        );

        return NextResponse.json({ message: "PDF Generated", pdfUrl });
    } catch (err: any) {
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'transport-challans');
