import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { updatePlan } from "@/lib/services/plan.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const result = await updatePlan(params.id, await readJson(request), auditContextFrom(request, token));
        return NextResponse.json(result);
    } catch (err) {
        return errorResponse(err, "update plan");
    }
};

export const PUT = withAuth(putHandler, ["masterAdmin"]);
