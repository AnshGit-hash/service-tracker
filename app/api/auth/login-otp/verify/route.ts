import { NextResponse } from "next/server";
import { verifyLoginOtp } from "@/lib/services/loginOtp.service";

export async function POST(request: Request) {
    try {
        const { selectedUserId, phone, otp } = await request.json();
        if (!selectedUserId || !phone || !otp) {
            return NextResponse.json({ error: "User, phone, and OTP are required." }, { status: 400 });
        }

        const result = await verifyLoginOtp({ selectedUserId, phone, otp });

        const response = NextResponse.json({ user: result.user, token: result.token });
        response.cookies.set({
            name: "token",
            value: result.token,
            httpOnly: true,
            path: "/",
            maxAge: 86400, // 1 day
        });
        return response;
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to verify OTP.";
        return NextResponse.json({ error: message }, { status: 401 });
    }
}
