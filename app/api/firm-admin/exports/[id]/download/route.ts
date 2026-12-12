import { Readable } from "node:stream";
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { HttpError } from "@/lib/security/validation";
import { openExportDownload } from "@/lib/services/dataExport.service";
import { errorResponse } from "@/lib/services/planHttp";

// Streams the export zip through the app: only the firm's own owner or admin, never a storage link. Read-only-safe (route table).
const getHandler = async (_request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) throw new HttpError("No firm.", 403);
        const { stream, bytes, filename } = await openExportDownload(token.firmId, params.id);
        return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
            status: 200,
            headers: { "Content-Type": "application/zip", "Content-Length": String(bytes), "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" },
        });
    } catch (err) {
        if (err instanceof HttpError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
        return errorResponse(err, "download export");
    }
};

export const GET = withAuth(getHandler, ["owner", "firmAdmin"]);
