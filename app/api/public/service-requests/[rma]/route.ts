import { guardPublic } from "@/lib/entitlements/guard-public";
import { type NextRequest, NextResponse } from "next/server";
import { getServiceRequestByRma } from "@/lib/services/public.service";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { asString } from "@/lib/security/validation";

export async function GET(request: NextRequest, { params }: { params: Promise<{ rma: string }> }) {
    const gate = await guardPublic({ route: "public/service-requests", method: "GET", gate: "full", headers: request.headers });
    if (gate) return gate;
    try {
        const { rma } = await params;
        const code = asString(rma, 40);
        if (!code) {
            return NextResponse.json({ error: "RMA Code is required." }, { status: 400 });
        }

        // The code is the only secret here, so guessing is limited per address.
        await enforceRateLimits(
            [{ scope: "public-track:ip", subject: getClientIp(request), limit: 60, windowSeconds: 900 }],
            "Too many lookups. Please try again in a few minutes."
        );

        const serviceRequest = await getServiceRequestByRma(code);

        if (!serviceRequest) {
            return NextResponse.json({ error: "Service request not found." }, { status: 404 });
        }

        return NextResponse.json(serviceRequest);
    } catch (error) {
        return errorResponse(error, "An internal server error occurred.");
    }
}
