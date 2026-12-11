import { NextResponse } from "next/server";
import { getInstanceInfo } from "@/lib/services/instance.service";

// Public, both editions: what the sign-in pages and the mobile connect flow read before anyone is signed in. No business data.
export async function GET() {
    try {
        return NextResponse.json(await getInstanceInfo(), { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        console.error("Failed to read the instance info:", error);
        return NextResponse.json({ error: "The server could not answer. Try again." }, { status: 503 });
    }
}
