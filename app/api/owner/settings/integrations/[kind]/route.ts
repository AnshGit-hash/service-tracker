import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, readJsonObject } from "@/lib/security/validation";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { updateEmailSettings, updateWhatsAppSettings } from "@/lib/services/ownerSettings.service";

// Partial update: a blank or missing secret keeps the stored one. Storage has no editable settings (it comes from the server's environment).
const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { kind: string } }) => {
    try {
        const body = await readJsonObject(request);
        const context = auditContextFrom(request, token);
        if (params.kind === "whatsapp") return NextResponse.json(await updateWhatsAppSettings(body, context, token.firmId));
        if (params.kind === "email") return NextResponse.json(await updateEmailSettings(body, context, token.firmId));
        throw new HttpError("Not found.", 404);
    } catch (error) {
        return errorResponse(error, "Failed to save the settings.");
    }
};

export const PUT = withAuth(putHandler, ["owner"]);
