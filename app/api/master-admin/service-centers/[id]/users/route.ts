// Master admin: switch back on the users of one service center that the old expiry rule switched off (docs/API.md L2).
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { listServiceCenterInactiveUsers, reactivateServiceCenterUsers } from "@/lib/services/firmAccess.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const getHandler = async (_request: NextRequest, _token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        return NextResponse.json(await listServiceCenterInactiveUsers(params.id));
    } catch (err) {
        return errorResponse(err, "list service center inactive users");
    }
};

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        return NextResponse.json(await reactivateServiceCenterUsers(params.id, await readJson(request), auditContextFrom(request, token)));
    } catch (err) {
        return errorResponse(err, "reactivate service center users");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
export const PUT = withAuth(putHandler, ["masterAdmin"]);
