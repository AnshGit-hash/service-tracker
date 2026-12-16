import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { listFirmTemplates } from "@/lib/services/firmWhatsApp.service";

const getHandler = async (request: NextRequest) => {
    try {
        const { status, body } = await listFirmTemplates(request.nextUrl.searchParams.get("refresh") === "1");
        return NextResponse.json(body, { status });
    } catch (error) {
        return errorResponse(error, "Failed to load templates");
    }
};

export const GET = withAuth(getHandler, ["firmAdmin"]);
