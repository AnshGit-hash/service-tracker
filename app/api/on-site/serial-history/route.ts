import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getSerialHistory } from "@/lib/services/serialHistory.service";

/**
 * What the system already knows about a serial number: earlier RMA and on-site
 * jobs, whether it is a replacement unit, and the warranty carry-over for the
 * customer asking (?phone=). Shown while a call is being logged.
 */
export const GET = withAuth(async (request, token) => {
    try {
        const url = new URL(request.url);
        const history = await getSerialHistory(token.firmId!, url.searchParams.get("serial") ?? "", {
            customerPhone: url.searchParams.get("phone") ?? "",
            excludeRequestId: url.searchParams.get("excludeId") ?? "",
            role: token.role,
        });
        return NextResponse.json({ history });
    } catch (error: any) {
        console.error("Serial history failed:", error);
        return NextResponse.json({ error: "Could not look up this serial number." }, { status: 500 });
    }
}, ["firmAdmin", "employee", "engineer", "branchManager"], "on-site");
