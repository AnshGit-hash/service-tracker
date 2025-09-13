import { type NextRequest, NextResponse } from "next/server";
import { handleRegistration } from "@/lib/services/register.service";

export async function POST(request: NextRequest) {
    try {
        const body = await request.json();
        const result = await handleRegistration(body);
        return NextResponse.json(result, { status: 201 });
    } catch (error: any) {
        console.error("Registration failed:", error);
        return NextResponse.json({ error: error.message || "An internal server error occurred." }, { status: 409 });
    }
}
