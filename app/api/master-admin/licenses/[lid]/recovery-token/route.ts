import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { issueRecoveryToken } from "@/lib/services/licenseIssuer.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { lid: string } }) => {
    try {
        const result = await issueRecoveryToken(params.lid, await readJson(request), auditContextFrom(request, token));
        return NextResponse.json(result, { status: 201 });
    } catch (err) {
        return errorResponse(err, "issue recovery token");
    }
};

export const POST = withAuth(postHandler, ["masterAdmin"]);
