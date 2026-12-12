import { guardPublic } from "@/lib/entitlements/guard-public";
import { type NextRequest, NextResponse } from "next/server";
import { edition } from "@/lib/edition";
import { RecoveryInvalidError, redeemRecovery, requestHostOf } from "@/lib/license/install";
import { getClientIp } from "@/lib/security/client-ip";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/services/planHttp";

// Public, rate-limited, single-firm only (docs/ARCHITECTURE.md P2.10.7). The token is the credential.
export async function POST(request: NextRequest) {
    const gate = await guardPublic({ route: "license/recover", method: "POST", gate: "setup-only" });
    if (gate) return gate;
    if (edition() !== "single-firm") return NextResponse.json({ error: "Not found.", code: "EDITION_NOT_AVAILABLE" }, { status: 404 });
    try {
        const ip = getClientIp(request);
        await enforceRateLimits([{ scope: "license-recover:ip", subject: ip, limit: 10, windowSeconds: 3600 }]);
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const text = (value: unknown) => (typeof value === "string" ? value : undefined);
        const token = text(body?.token);
        const newPassword = text(body?.newPassword);
        if (!token || !newPassword || token.length > 8_000 || newPassword.length > 200) {
            return NextResponse.json({ error: "Invalid request.", code: "VALIDATION" }, { status: 400 });
        }
        await redeemRecovery(
            { token, newPassword, newEmail: text(body?.newEmail), newPhone: text(body?.newPhone), requestHost: requestHostOf(request.headers) },
            { actor: { system: "license" }, requestIp: ip === "unknown" ? null : ip.slice(0, 64), source: "web" },
        );
        return NextResponse.json({ ok: true });
    } catch (err) {
        if (err instanceof RecoveryInvalidError) return NextResponse.json({ error: err.message, code: "RECOVERY_INVALID", reason: err.reason }, { status: 400 });
        if (err instanceof HttpError) {
            const headers = err.status === 429 ? { "Retry-After": String(err.extra.retryAfterSeconds ?? 60) } : undefined;
            return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status, headers });
        }
        return errorResponse(err, "redeem recovery token");
    }
}
