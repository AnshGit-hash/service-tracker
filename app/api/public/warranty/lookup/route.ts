import type { NextRequest } from "next/server";
import { answerLookup } from "@/lib/brand-warranty/lookup-http";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { getClientIp } from "@/lib/security/client-ip";

/** `?brand=<slug>&serial=<serial>`: the warranty of one unit, for anyone. */
export async function GET(request: NextRequest) {
    const gate = await guardPublic({ route: "public/warranty/lookup", method: "GET", gate: "full", headers: request.headers });
    return gate ?? answerLookup(request, { scope: "public-warranty:ip", subject: getClientIp(request), limit: 60 });
}
