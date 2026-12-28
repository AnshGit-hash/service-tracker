import { NextResponse, type NextRequest } from "next/server";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { asString } from "@/lib/security/validation";
import { MAX_SERIAL_LENGTH } from "@/lib/brand-warranty/serials";
import { lookupWarranty } from "@/lib/services/brandWarranty.service";

/** `?brand=<slug>&serial=<serial>`: the warranty of one unit, for anyone. */
export async function GET(request: NextRequest) {
    const gate = await guardPublic({ route: "public/warranty/lookup", method: "GET", gate: "full", headers: request.headers });
    if (gate) return gate;
    try {
        const brand = asString(request.nextUrl.searchParams.get("brand"), 80)?.trim();
        const serial = asString(request.nextUrl.searchParams.get("serial"), MAX_SERIAL_LENGTH * 2)?.trim();
        if (!brand) return NextResponse.json({ error: "Choose a brand." }, { status: 400 });
        if (!serial) return NextResponse.json({ error: "Enter the serial number." }, { status: 400 });

        // Serial numbers run in sequence, so walking through a brand's whole register is limited per address.
        await enforceRateLimits([{ scope: "public-warranty:ip", subject: getClientIp(request), limit: 60, windowSeconds: 900 }], "Too many checks. Please try again in a few minutes.");

        const lookup = await lookupWarranty(brand, serial);
        if (lookup.found) return NextResponse.json(lookup.result);
        if (lookup.reason === "brand") return NextResponse.json({ error: "This brand is not available here.", code: "BRAND_NOT_FOUND" }, { status: 404 });
        return NextResponse.json({ error: "This serial number is not registered with the brand.", code: "SERIAL_NOT_FOUND", brand: lookup.brand }, { status: 404 });
    } catch (error) {
        return errorResponse(error, "Could not check the warranty. Please try again.");
    }
}
