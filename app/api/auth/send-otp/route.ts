import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

export async function POST(request: NextRequest) {
    try {
        const { phone } = await request.json();

        if (!phone) {
            return NextResponse.json({ error: "Phone number is required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        // 1. Check if user already exists
        const existingUser = await db.collection("users").findOne({ phone });
        if (existingUser) {
            return NextResponse.json({ error: "This phone number is already registered. Please login." }, { status: 409 });
        }

        // 2. Generate 6-digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        // 3. Store OTP with Expiry (10 minutes)
        await db.collection("registrationOtps").updateOne(
            { phone },
            {
                $set: {
                    otp,
                    createdAt: new Date()
                }
            },
            { upsert: true }
        );

        // Ensure index exists for auto-deletion
        await db.collection("registrationOtps").createIndex({ "createdAt": 1 }, { expireAfterSeconds: 600 });

        // 4. Send WhatsApp Message
        // Exact structure from ChatMitra support
        await sendWhatsAppMessage({
            recipient_mobile_number: phone,
            customer_name: "User", // Added as per support example
            messages: [
                {
                    kind: "template",
                    template: {
                        name: "service_closure_otp",
                        language: "en",
                        components: [
                            {
                                type: "body",
                                parameters: [
                                    { type: "text", text: otp }
                                ]
                            },
                            {
                                type: "button",
                                sub_type: "url",
                                index: "0",
                                parameters: [
                                    { type: "text", text: otp }
                                ]
                            }
                        ]
                    }
                }
            ]
        });

        return NextResponse.json({ message: "OTP sent successfully." });

    } catch (error: any) {
        console.error("OTP Error:", error);
        return NextResponse.json({ error: error.message || "Failed to send OTP." }, { status: 500 });
    }
}