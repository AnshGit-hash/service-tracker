import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { getFirmAccess, renewFirm } from "@/lib/services/firmAccess.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const getHandler = async (_request: NextRequest, _token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        return NextResponse.json(await getFirmAccess(params.id));
    } catch (err) {
        return errorResponse(err, "get firm access");
    }
};

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        return NextResponse.json(await renewFirm(params.id, await readJson(request), auditContextFrom(request, token)));
    } catch (err) {
        return errorResponse(err, "renew firm");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
export const PUT = withAuth(putHandler, ["masterAdmin"]);
