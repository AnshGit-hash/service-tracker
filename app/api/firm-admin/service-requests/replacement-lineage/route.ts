// app/api/firm-admin/service-requests/replacement-lineage/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { findReplacementLineage } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { searchParams } = new URL(request.url);
        const serialNumber = searchParams.get('serialNumber');
        const contactId = searchParams.get('contactId') || undefined;
        if (!serialNumber) {
            return NextResponse.json({ error: "Serial number is required." }, { status: 400 });
        }

        const lineage = await findReplacementLineage(token.firmId, serialNumber, contactId);
        return NextResponse.json(lineage);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to look up replacement lineage:", err);
        return NextResponse.json({ error: "Failed to look up replacement lineage.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'service-requests');
