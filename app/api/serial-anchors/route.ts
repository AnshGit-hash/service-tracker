import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { asString } from "@/lib/security/validation";
import { getAnchorView } from "@/lib/services/serialAnchor.service";

/**
 * The purchase-date anchor of a serial number, for the intake screens (web and Flutter): the effective date, whether the
 * field is locked, where the date came from and the replacement chain. Always scoped to the caller's firm.
 *   ?serial=   required
 *   ?companyId=  the brand being registered (an RMA item), to spot a serial first registered under another brand
 *   ?jobKind=rma|on_site&jobId=  the job being edited, so the view can say whether its first date may still be fixed there
 */
export const GET = withAuth(async (request, token) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        // The apps call this after a short pause on every serial the user types: cap it per user.
        await enforceRateLimits([{ scope: "serial-anchor:lookup:user", subject: token.id, limit: 120, windowSeconds: 60 }], "Too many lookups. Wait a moment and try again.");
        const params = new URL(request.url).searchParams;
        const serial = asString(params.get("serial") ?? "", 120)?.trim();
        if (!serial) return NextResponse.json({ error: "serial is required.", code: "SERIAL_REQUIRED" }, { status: 400 });
        const jobKind = params.get("jobKind");
        const jobId = asString(params.get("jobId") ?? "", 24);
        const job = jobKind === "rma" || jobKind === "on_site" ? (jobId ? { kind: jobKind as "rma" | "on_site", id: jobId } : undefined) : undefined;
        const anchor = await getAnchorView(token.firmId, serial, { role: token.role, job, companyId: params.get("companyId") });
        return NextResponse.json({ anchor });
    } catch (error) {
        return errorResponse(error, "Could not look up this serial number.");
    }
}, ["firmAdmin", "employee", "engineer", "branchManager"], ["service-requests", "on-site"]);
