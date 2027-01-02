// app/api/firm-admin/reports/collections/route.ts
// Kept only for phones with an older app version: the website and the current app have no Collections screen.
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getServiceChargeCollectionsReport } from "@/lib/services/serviceRequest.service";

export const GET = withAuth(async (request: NextRequest, token) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm context missing." }, { status: 403 });
        }
        const { searchParams } = new URL(request.url);
        const from = searchParams.get("from") || undefined;
        const to = searchParams.get("to") || undefined;
        const report = await getServiceChargeCollectionsReport(token.firmId, {
            from,
            to,
        });
        return NextResponse.json(report);
    } catch (error: any) {
        return NextResponse.json(
            { error: error.message || "Failed to load collections report." },
            { status: 500 }
        );
    }
// No employee-facing UI ever surfaced this report, and it exposes firm-wide revenue — restrict to firmAdmin rather than adding a new
// employee module-permission key for a feature employees were never meant to see.
}, ["firmAdmin"]);
