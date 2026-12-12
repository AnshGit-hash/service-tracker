import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { sendFirmTemplate } from "@/lib/services/firmWhatsApp.service";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { status, body } = await sendFirmTemplate(token, await readJsonObject(request));
        return NextResponse.json(body, { status });
    } catch (error) {
        return errorResponse(error, "Failed to send template");
    }
};

export const POST = withAuth(postHandler, ["firmAdmin"]);
