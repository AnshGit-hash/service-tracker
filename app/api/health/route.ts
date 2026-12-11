import { NextResponse, type NextRequest } from "next/server";
import { getHealth, limitPublicStatus } from "@/lib/services/instance.service";
import { HttpError } from "@/lib/security/validation";

// Public, both editions. Status only: 200 when everything is fine, otherwise 503 with the same body. Limited per address, and the
// checks behind it are cached for a few seconds.
export async function GET(request: NextRequest) {
    try {
        await limitPublicStatus(request, "health");
    } catch (error) {
        if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Retry-After": String((error.extra as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? 60) } });
        throw error;
    }
    const health = await getHealth();
    return NextResponse.json(health, { status: health.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
