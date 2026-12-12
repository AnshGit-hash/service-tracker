import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { createPlan, listPlans } from "@/lib/services/plan.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const getHandler = async () => {
    try {
        return NextResponse.json({ plans: await listPlans() });
    } catch (err) {
        return errorResponse(err, "list plans");
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const plan = await createPlan(await readJson(request), auditContextFrom(request, token));
        return NextResponse.json({ plan }, { status: 201 });
    } catch (err) {
        return errorResponse(err, "create plan");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
export const POST = withAuth(postHandler, ["masterAdmin"]);
