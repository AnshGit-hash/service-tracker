import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { updateInstallationDetails } from "@/lib/services/installation.service";
import { Installation } from "@/lib/models/installation.model";

export const GET = withAuth(async (request, token, { params }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { db } = await connectToDatabase();
        const query: any = { _id: new ObjectId(params.id), firmId: new ObjectId(token.firmId) };
        if (token.role === "engineer") {
            query["assignedEngineers.engineerId"] = new ObjectId(token.id);
        }
        const installation = await db.collection<Installation>("installations").findOne(query);
        if (!installation) {
            return NextResponse.json({ error: "Installation not found or access denied." }, { status: 404 });
        }
        return NextResponse.json(installation);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'installation');

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        await updateInstallationDetails(params.id, token, body);
        return NextResponse.json({ success: true });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['firmAdmin', 'employee'], 'installation');
