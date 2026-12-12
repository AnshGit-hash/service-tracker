import { NextResponse } from "next/server";
import { listPublicFirms } from "@/lib/services/public.service";

export async function GET() {
    try {
        return NextResponse.json(await listPublicFirms());
    } catch (error) {
        console.error("Failed to fetch public firms list:", error);
        return NextResponse.json({ error: "Failed to fetch firms" }, { status: 500 });
    }
}
