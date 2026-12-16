import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getLicenseView, installLicense } from "@/lib/license/install";
import type { DecodedToken } from "@/lib/models/user.model";
import { HttpError } from "@/lib/security/validation";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { errorResponse, readJson } from "@/lib/services/planHttp";

// Single-firm only (route table). Reachable by the owner while the license is invalid, so a corrected key can be pasted.

function firmIdOf(token: DecodedToken): string {
    if (!token.firmId) throw new HttpError("No firm.", 403);
    return token.firmId;
}

function failure(err: unknown, context: string) {
    if (err instanceof HttpError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
    return errorResponse(err, context);
}

const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        return NextResponse.json(await getLicenseView(firmIdOf(token)));
    } catch (err) {
        return failure(err, "get license");
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const body = (await readJson(request)) as { licenseText?: unknown };
        if (typeof body?.licenseText !== "string" || body.licenseText.length === 0 || body.licenseText.length > 50_000) {
            return NextResponse.json({ error: "Invalid request.", code: "VALIDATION", fields: { licenseText: "Paste the license key." } }, { status: 400 });
        }
        await installLicense(body.licenseText, auditContextFrom(request, token));
        return NextResponse.json(await getLicenseView(firmIdOf(token)));
    } catch (err) {
        return failure(err, "install license");
    }
};

export const GET = withAuth(getHandler, ["owner", "firmAdmin"]);
export const POST = withAuth(postHandler, ["owner"]);
