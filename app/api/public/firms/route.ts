import { guardPublic } from "@/lib/entitlements/guard-public";
import { NextResponse } from "next/server";
import { listPublicFirms } from "@/lib/services/public.service";

export async function GET(request: Request) {
    const gate = await guardPublic({ route: "public/firms", method: "GET", gate: "full", headers: request.headers });
    if (gate) return gate;
    try {
        return NextResponse.json(await listPublicFirms());
    } catch (error) {
        console.error("Failed to fetch public firms list:", error);
        return NextResponse.json({ error: "Failed to fetch firms" }, { status: 500 });
    }
}
