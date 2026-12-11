import { type NextRequest, NextResponse } from "next/server";
import { HttpError } from "@/lib/security/validation";
import { limitDirectoryLookups, lookupDirectory } from "@/lib/services/directory.service";

// Public, rate-limited, SaaS only (docs/API.md L3, ARCHITECTURE P2.12). Company code -> server address for the mobile connect flow.
// A code that never existed, one that is switched off and one with the wrong shape all get the same 404.
export async function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
    if (process.env.SMARTCARE_EDITION === "single-firm") return NextResponse.json({ error: "Not found.", code: "EDITION_NOT_AVAILABLE" }, { status: 404 });
    try {
        await limitDirectoryLookups(request);
        const entry = await lookupDirectory((await context.params).code);
        if (!entry) return NextResponse.json({ error: "Unknown company code." }, { status: 404, headers: { "Cache-Control": "no-store" } });
        return NextResponse.json(entry, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Retry-After": String((error.extra as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? 60) } });
        console.error("Failed to look up a company code:", error instanceof Error ? error.message : "unknown error");
        return NextResponse.json({ error: "The server could not answer. Try again." }, { status: 503 });
    }
}
