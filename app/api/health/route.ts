import { NextResponse } from "next/server";
import { getHealth } from "@/lib/services/instance.service";

// Public, both editions. Status only: 200 when everything is fine, otherwise 503 with the same body.
export async function GET() {
    const health = await getHealth();
    return NextResponse.json(health, { status: health.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
