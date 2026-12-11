import { guardPublic } from "@/lib/entitlements/guard-public";
import { NextResponse } from "next/server";
import { lookupPasswordResetAccounts } from "@/lib/services/passwordReset.service";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { identifierKey } from "@/lib/utils/phone";
import { readJsonObject, requireString } from "@/lib/security/validation";

export async function POST(request: Request) {
    const gate = await guardPublic({ route: "auth/forgot-password/lookup", method: "POST", gate: "setup-only" });
    if (gate) return gate;
    try {
        const body = await readJsonObject(request);
        const identifier = requireString(body.identifier, "Identifier", 254).trim();

        await enforceRateLimits([
            { scope: "forgot-lookup:ip", subject: getClientIp(request), limit: 30, windowSeconds: 900 },
            { scope: "forgot-lookup:identifier", subject: identifierKey(identifier), limit: 10, windowSeconds: 900 },
        ]);

        const result = await lookupPasswordResetAccounts(identifier);
        return NextResponse.json(result);
    } catch (error) {
        return errorResponse(error, "Lookup failed.");
    }
}
