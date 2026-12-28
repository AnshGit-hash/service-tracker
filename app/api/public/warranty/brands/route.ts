import { NextResponse } from "next/server";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { errorResponse } from "@/lib/security/http";
import { listPublicBrands } from "@/lib/services/brandWarranty.service";

/** The brands a visitor can choose from on /warranty. */
export async function GET(request: Request) {
    const gate = await guardPublic({ route: "public/warranty/brands", method: "GET", gate: "full", headers: request.headers });
    if (gate) return gate;
    try {
        return NextResponse.json({ brands: await listPublicBrands() });
    } catch (error) {
        return errorResponse(error, "Could not load the brands. Please try again.");
    }
}
