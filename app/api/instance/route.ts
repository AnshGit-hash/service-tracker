import { NextResponse, type NextRequest } from "next/server";
import { getInstanceInfo, limitPublicStatus } from "@/lib/services/instance.service";
import { HttpError } from "@/lib/security/validation";

// Public, both editions: what the sign-in pages and the mobile connect flow read before anyone is signed in. No business data.
// Limited per address.
export async function GET(request: NextRequest) {
    try {
        await limitPublicStatus(request, "instance");
        return NextResponse.json(await getInstanceInfo(), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        if (error instanceof HttpError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Retry-After": String((error.extra as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds ?? 60) } });
        console.error("Failed to read the instance info:", error);
        return NextResponse.json({ error: "The server could not answer. Try again." }, { status: 503 });
    }
}
