import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { isSingleFirm } from "@/lib/edition";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { editionNotAvailable, getInstallFirm } from "@/lib/services/singleFirm.service";
import { Inquiry } from "@/lib/models/inquiry.model";
import { notifyInquiryReceived } from "@/lib/services/notification-events";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { optionalString, readJsonObject } from "@/lib/security/validation";

export async function POST(request: NextRequest) {
    const gate = await guardPublic({ route: "public/inquiries", method: "POST", gate: "full", headers: request.headers });
    if (gate) return gate;
    try {
        // Each inquiry notifies every master admin, so unauthenticated submissions are capped per address.
        await enforceRateLimits(
            [{ scope: "inquiry:ip", subject: getClientIp(request), limit: 10, windowSeconds: 3600 }],
            "Too many submissions. Please try again later."
        );

        const { db } = await connectToDatabase();
        const body = await readJsonObject(request);

        // Single-firm: the inquiry is the firm's own (needs public tracking, M3), and there are no firm registration requests.
        if (isSingleFirm()) {
            if (body.type === "registration_request") throw editionNotAvailable();
            const refusal = await guardPublic({ firmId: (await getInstallFirm())?._id.toString(), route: "public/inquiries", method: "POST", module: "public-tracking", gate: "none" });
            if (refusal) return refusal;
        }

        const name = optionalString(body.name, "Name", 120);
        const email = optionalString(body.email, "Email", 254);
        const phone = optionalString(body.phone, "Phone", 32);
        const type = optionalString(body.type, "Type", 40);

        // Basic Validation
        if (!name || !email || !phone || !type) {
            return NextResponse.json(
                { error: "Missing required fields (name, email, phone, type)." },
                { status: 400 }
            );
        }
        if (type !== 'general_inquiry' && type !== 'registration_request') {
            return NextResponse.json({ error: "Invalid inquiry type." }, { status: 400 });
        }

        const newInquiry: Inquiry = {
            name,
            email,
            phone,
            message: optionalString(body.message, "Message", 2000) || "",
            type,
            status: 'pending',

            // Optional fields for registration
            role: optionalString(body.role, "Role", 40),
            firmName: optionalString(body.firmName, "Firm name", 160),
            address: optionalString(body.address, "Address", 500),
            website: optionalString(body.website, "Website", 200),
            adminName: optionalString(body.adminName, "Admin name", 120),
            adminEmail: optionalString(body.adminEmail, "Admin email", 254),
            adminPhone: optionalString(body.adminPhone, "Admin phone", 32),

            createdAt: new Date(),
            updatedAt: new Date(),
        };

        const result = await db.collection("inquiries").insertOne(newInquiry);
        await notifyInquiryReceived({ _id: result.insertedId, name: newInquiry.name, firmName: newInquiry.firmName, type: newInquiry.type });

        return NextResponse.json(
            { message: "Inquiry submitted successfully", id: result.insertedId },
            { status: 201 }
        );

    } catch (error: any) {
        return errorResponse(error, "Internal server error.");
    }
}
