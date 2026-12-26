// app/api/owner/settings/tally/connection/route.ts
// Single-firm: the owner's Tally connection (docs/TALLY_CONNECTOR.md). GET the state; POST `{ action, key?, collection? }`.
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, readJsonObject } from "@/lib/security/validation";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { getConnectionView, runConnectionAction } from "@/lib/services/tallyConnector.service";
import { TallyNotConfiguredError, tallySetupNeededBody } from "@/lib/tally-mongodb";

function failure(error: unknown, fallback: string) {
    if (error instanceof TallyNotConfiguredError) return NextResponse.json(tallySetupNeededBody(error), { status: 503 });
    return errorResponse(error, fallback);
}

const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) throw new HttpError("User is not associated with a firm.", 403);
        return NextResponse.json(await getConnectionView(token.firmId));
    } catch (error) {
        return failure(error, "Failed to load the Tally connection.");
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) throw new HttpError("User is not associated with a firm.", 403);
        return NextResponse.json(await runConnectionAction(token.firmId, await readJsonObject(request), auditContextFrom(request, token)));
    } catch (error) {
        return failure(error, "Failed to change the Tally connection.");
    }
};

export const GET = withAuth(getHandler, ["owner"]);
export const POST = withAuth(postHandler, ["owner"]);
