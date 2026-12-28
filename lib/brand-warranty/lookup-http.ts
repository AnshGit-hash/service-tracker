// lib/brand-warranty/lookup-http.ts
// The answer to `?brand=<slug>&serial=<serial>`, the same for a visitor (/api/public/warranty/lookup) and for anyone signed in
// (/api/warranty/lookup). Only the limit differs. Serial numbers run in sequence, so walking through a register is limited.

import { NextResponse, type NextRequest } from "next/server";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { asString } from "@/lib/security/validation";
import { lookupWarranty } from "@/lib/services/brandWarranty.service";
import { MAX_SERIAL_LENGTH } from "./serials";

export async function answerLookup(request: NextRequest, limit: { scope: string; subject: string; limit: number }): Promise<NextResponse> {
    try {
        const brand = asString(request.nextUrl.searchParams.get("brand"), 80)?.trim();
        const serial = asString(request.nextUrl.searchParams.get("serial"), MAX_SERIAL_LENGTH * 2)?.trim();
        if (!brand) return NextResponse.json({ error: "Choose a brand." }, { status: 400 });
        if (!serial) return NextResponse.json({ error: "Enter the serial number." }, { status: 400 });

        await enforceRateLimits([{ ...limit, windowSeconds: 900 }], "Too many checks. Please try again in a few minutes.");

        const lookup = await lookupWarranty(brand, serial);
        if (lookup.found) return NextResponse.json(lookup.result);
        if (lookup.reason === "brand") return NextResponse.json({ error: "This brand is not available here.", code: "BRAND_NOT_FOUND" }, { status: 404 });
        return NextResponse.json({ error: "This serial number is not registered with the brand.", code: "SERIAL_NOT_FOUND", brand: lookup.brand }, { status: 404 });
    } catch (error) {
        return errorResponse(error, "Could not check the warranty. Please try again.");
    }
}
