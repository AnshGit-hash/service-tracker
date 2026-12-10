import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { setPlanArchived } from "@/lib/services/plan.service";
import { errorResponse } from "@/lib/services/planHttp";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const plan = await setPlanArchived(params.id, false, auditContextFrom(request, token));
        return NextResponse.json({ plan });
    } catch (err) {
        return errorResponse(err, "unarchive plan");
    }
};

export const POST = withAuth(postHandler, ["masterAdmin"]);
