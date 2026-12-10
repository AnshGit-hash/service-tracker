import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { applyTemplateToFirm } from "@/lib/services/plan.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        return NextResponse.json(await applyTemplateToFirm(params.id, await readJson(request), auditContextFrom(request, token)));
    } catch (err) {
        return errorResponse(err, "apply template");
    }
};

export const POST = withAuth(postHandler, ["masterAdmin"]);
