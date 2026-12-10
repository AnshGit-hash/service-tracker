import { type NextRequest, NextResponse } from "next/server";
import { invalidateProvider } from "@/lib/entitlements/provider";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";
import { getProviderSetting, setProviderSetting } from "@/lib/services/providerSettings.service";

const getHandler = async () => {
    try {
        return NextResponse.json(await getProviderSetting());
    } catch (err) {
        return errorResponse(err, "get provider setting");
    }
};

const putHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const saved = await setProviderSetting(await readJson(request), auditContextFrom(request, token));
        invalidateProvider();
        return NextResponse.json(saved);
    } catch (err) {
        return errorResponse(err, "set provider setting");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
export const PUT = withAuth(putHandler, ["masterAdmin"]);
