import { NextResponse } from "next/server";
import { resetPasswordWithOtp } from "@/lib/services/passwordReset.service";

export async function POST(request: Request) {
    try {
        const { selectedUserId, phone, otp, newPassword } = await request.json();

        const result = await resetPasswordWithOtp({
            selectedUserId,
            phone,
            otp,
            newPassword,
        });

        return NextResponse.json(result);
    } catch (error) {
        const message = error instanceof Error ? error.message : "Password reset failed.";
        const status =
            message.includes("Invalid OTP") || message.includes("expired")
                ? 400
                : message.includes("inactive")
                  ? 403
                  : 400;
        return NextResponse.json({ error: message }, { status });
    }
}
