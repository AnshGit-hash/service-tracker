import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { HttpError } from "@/lib/security/validation";
import { getExport } from "@/lib/services/dataExport.service";
import { errorResponse } from "@/lib/services/planHttp";

const getHandler = async (_request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) throw new HttpError("No firm.", 403);
        return NextResponse.json(await getExport(token.firmId, params.id), { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
        if (err instanceof HttpError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
        return errorResponse(err, "get export");
    }
};

export const GET = withAuth(getHandler, ["owner", "firmAdmin"]);
