import { NextResponse } from "next/server";
import { sendPasswordResetOtp } from "@/lib/services/passwordReset.service";

export async function POST(request: Request) {
    try {
        const { identifier, selectedUserId } = await request.json();
        if (!identifier || typeof identifier !== "string") {
            return NextResponse.json({ error: "Identifier is required." }, { status: 400 });
        }

        const result = await sendPasswordResetOtp(
            identifier.trim(),
            typeof selectedUserId === "string" ? selectedUserId : undefined
        );
        return NextResponse.json(result);
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to send OTP.";
        const status = message.includes("inactive") ? 403 : 400;
        return NextResponse.json({ error: message }, { status });
    }
}
