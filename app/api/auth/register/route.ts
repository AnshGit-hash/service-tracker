import { type NextRequest, NextResponse } from "next/server";
import { handleRegistration } from "@/lib/services/register.service";
import { connectToDatabase } from "@/lib/mongodb";

export async function POST(request: NextRequest) {
    try {
        const body = await request.json();

        // --- OTP VERIFICATION FOR CUSTOMERS ---
        if (body.role === 'customer') {
            const { phone, otp } = body;

            if (!otp) {
                return NextResponse.json({ error: "OTP is required for verification." }, { status: 400 });
            }

            const { db } = await connectToDatabase();
            const otpRecord = await db.collection("registrationOtps").findOne({ phone });

            if (!otpRecord) {
                return NextResponse.json({ error: "OTP expired or not found. Please resend." }, { status: 400 });
            }

            if (otpRecord.otp !== otp) {
                return NextResponse.json({ error: "Invalid OTP code." }, { status: 400 });
            }

            // Clean up OTP after successful check
            await db.collection("registrationOtps").deleteOne({ phone });
        }
        // --------------------------------------

        const result = await handleRegistration(body);
        return NextResponse.json(result, { status: 201 });
    } catch (error: any) {
        console.error("Registration failed:", error);
        return NextResponse.json({ error: error.message || "An internal server error occurred." }, { status: 409 });
    }
}