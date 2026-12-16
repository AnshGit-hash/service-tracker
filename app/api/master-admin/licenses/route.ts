import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { issueLicense, listLicenses } from "@/lib/services/licenseIssuer.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

const getHandler = async () => {
    try {
        return NextResponse.json(await listLicenses());
    } catch (err) {
        return errorResponse(err, "list licenses");
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const preview = request.nextUrl.searchParams.get("preview") === "true";
        const result = await issueLicense(await readJson(request), auditContextFrom(request, token), { preview });
        return "preview" in result ? NextResponse.json({ summary: result.summary }) : NextResponse.json(result, { status: 201 });
    } catch (err) {
        return errorResponse(err, "issue license");
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
export const POST = withAuth(postHandler, ["masterAdmin"]);
