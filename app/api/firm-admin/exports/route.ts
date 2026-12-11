import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { HttpError } from "@/lib/security/validation";
import { listExports, startExport } from "@/lib/services/dataExport.service";
import { errorResponse } from "@/lib/services/planHttp";

// Full data export (docs/ARCHITECTURE.md P2.11.6). Both editions, owner and firm admin, allowed in read-only (route table).
const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) throw new HttpError("No firm.", 403);
        return NextResponse.json(await listExports(token.firmId), { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
        if (err instanceof HttpError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
        return errorResponse(err, "list exports");
    }
};

const postHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) throw new HttpError("No firm.", 403);
        const { id, status } = await startExport(token.firmId, { id: token.id, name: token.name, role: token.role });
        return NextResponse.json({ id, status }, { status: 202 });
    } catch (err) {
        if (err instanceof HttpError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
        return errorResponse(err, "start export");
    }
};

export const GET = withAuth(getHandler, ["owner", "firmAdmin"]);
export const POST = withAuth(postHandler, ["owner", "firmAdmin"]);
