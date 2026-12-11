import { type NextRequest, NextResponse } from "next/server";
import { getClientIp } from "@/lib/security/client-ip";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError } from "@/lib/security/validation";
import { licenseStatusToken } from "@/lib/services/licenseIssuer.service";
import { errorResponse } from "@/lib/services/planHttp";

// Public, rate-limited, SaaS only (docs/ARCHITECTURE.md P2.10.8). Answers with a signed revocation status. Sends no business data.
export async function GET(request: NextRequest) {
    if (process.env.SMARTCARE_EDITION === "single-firm") return NextResponse.json({ error: "Not found.", code: "EDITION_NOT_AVAILABLE" }, { status: 404 });
    try {
        const lid = request.nextUrl.searchParams.get("lid") ?? "";
        const seq = Number(request.nextUrl.searchParams.get("seq"));
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/.test(lid) || !Number.isInteger(seq) || seq < 1) {
            return NextResponse.json({ error: "Invalid request.", code: "VALIDATION" }, { status: 400 });
        }
        await enforceRateLimits([{ scope: "license-status:ip", subject: getClientIp(request), limit: 60, windowSeconds: 3600 }]);
        const token = await licenseStatusToken(lid, seq);
        return new NextResponse(token, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    } catch (err) {
        if (err instanceof HttpError) {
            const retry = Number(err.extra.retryAfterSeconds ?? 60);
            return NextResponse.json({ error: err.message }, { status: err.status, headers: { "Retry-After": String(retry) } });
        }
        return errorResponse(err, "license status");
    }
}
