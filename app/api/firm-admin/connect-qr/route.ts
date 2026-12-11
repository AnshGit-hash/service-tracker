import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { HttpError } from "@/lib/security/validation";
import { getConnectQr } from "@/lib/services/directory.service";
import { errorResponse } from "@/lib/services/planHttp";

// Both editions, owner and firm admin (docs/API.md L4, US-020). The text of the QR the store app scans on its connect screen.
const getHandler = async () => {
    try {
        return NextResponse.json(getConnectQr(), { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
        if (err instanceof HttpError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
        return errorResponse(err, "connect qr");
    }
};

export const GET = withAuth(getHandler, ["owner", "firmAdmin"]);
