import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError } from "@/lib/security/validation";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { LOGO_MAX_BYTES, updateBranding } from "@/lib/services/ownerSettings.service";

/** Room for the form fields around a logo of the largest allowed size. */
const BODY_LIMIT = LOGO_MAX_BYTES + 64 * 1024;

// Multipart `firmName?`, `logo?` (PNG, JPG, WebP or SVG, 2 MB max). `poweredBy` follows the license and cannot be set here.
const putHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) throw new HttpError("User is not associated with a firm.", 403);
        const length = Number(request.headers.get("content-length"));
        if (Number.isFinite(length) && length > BODY_LIMIT) throw new HttpError("The logo must be 2 MB or smaller.", 413, { code: "VALIDATION", fields: { logo: "The logo must be 2 MB or smaller." } });
        const form = await request.formData().catch(() => null);
        if (!form) throw new HttpError("Send the branding as a form.", 400);
        return NextResponse.json(await updateBranding(form, auditContextFrom(request, token), token.firmId));
    } catch (error) {
        return errorResponse(error, "Failed to save the branding.");
    }
};

export const PUT = withAuth(putHandler, ["owner"]);
