// app/api/master-admin/firms/[id]/tally-connection/route.ts
// SaaS: a firm's Tally connection, kept by the master admin (docs/TALLY_CONNECTOR.md). GET the state; POST `{ action, key?, collection? }`.
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject, requireObjectId } from "@/lib/security/validation";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { getConnectionView, runConnectionAction } from "@/lib/services/tallyConnector.service";
import { TallyNotConfiguredError, tallySetupNeededBody } from "@/lib/tally-mongodb";

function failure(error: unknown, fallback: string) {
    if (error instanceof TallyNotConfiguredError) return NextResponse.json(tallySetupNeededBody(error), { status: 503 });
    return errorResponse(error, fallback);
}

const getHandler = async (_request: NextRequest, _token: DecodedToken, context: { params: { id: string } }) => {
    try {
        return NextResponse.json(await getConnectionView(requireObjectId(context.params.id, "Firm id")));
    } catch (error) {
        return failure(error, "Failed to load the Tally connection.");
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken, context: { params: { id: string } }) => {
    try {
        const firmId = requireObjectId(context.params.id, "Firm id").toString();
        return NextResponse.json(await runConnectionAction(firmId, await readJsonObject(request), auditContextFrom(request, token)));
    } catch (error) {
        return failure(error, "Failed to change the Tally connection.");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
export const POST = withAuth(postHandler, ["masterAdmin"]);
