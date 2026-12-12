import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, readJsonObject } from "@/lib/security/validation";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { getTallySettings, updateTallySettings } from "@/lib/services/ownerSettings.service";

const getHandler = async () => {
    try {
        return NextResponse.json(await getTallySettings());
    } catch (error) {
        return errorResponse(error, "Failed to load the Tally settings.");
    }
};

const putHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) throw new HttpError("User is not associated with a firm.", 403);
        return NextResponse.json(await updateTallySettings(await readJsonObject(request), auditContextFrom(request, token), token.firmId));
    } catch (error) {
        return errorResponse(error, "Failed to save the Tally settings.");
    }
};

export const GET = withAuth(getHandler, ["owner"]);
export const PUT = withAuth(putHandler, ["owner"]);
