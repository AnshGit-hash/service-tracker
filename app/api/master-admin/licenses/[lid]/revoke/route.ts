import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { revokeLicense } from "@/lib/services/licenseIssuer.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { lid: string } }) => {
    try {
        const result = await revokeLicense(params.lid, await readJson(request), auditContextFrom(request, token));
        return NextResponse.json(result, { status: 200 });
    } catch (err) {
        return errorResponse(err, "revoke license");
    }
};

export const POST = withAuth(postHandler, ["masterAdmin"]);
