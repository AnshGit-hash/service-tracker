// app/api/firm-admin/service-requests/installation-lineage/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { findInstallationLineage } from "@/lib/services/installation.service";
import { moduleAllowsSideEffect } from "@/lib/entitlements/firm-checks";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { searchParams } = new URL(request.url);
        const serialNumber = searchParams.get('serialNumber');
        if (!serialNumber) {
            return NextResponse.json({ error: "Serial number is required." }, { status: 400 });
        }

        // Installation switched off: nothing to look up, so the RMA form simply gets no lineage (P2.1.4 rule 2).
        if (!(await moduleAllowsSideEffect(token.firmId, 'installation', 'installation-lineage'))) return NextResponse.json({ installed: false });
        const lineage = await findInstallationLineage(token.firmId, serialNumber);
        return NextResponse.json(lineage);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to look up installation lineage:", err);
        return NextResponse.json({ error: "Failed to look up installation lineage.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'service-requests');
