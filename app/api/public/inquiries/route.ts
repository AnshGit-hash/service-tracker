import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { Inquiry } from "@/lib/models/inquiry.model";
import { notifyInquiryReceived } from "@/lib/services/notification-events";

export async function POST(request: NextRequest) {
    try {
        const { db } = await connectToDatabase();
        const body = await request.json();

        // Basic Validation
        if (!body.name || !body.email || !body.phone || !body.type) {
            return NextResponse.json(
                { error: "Missing required fields (name, email, phone, type)." },
                { status: 400 }
            );
        }

        const newInquiry: Inquiry = {
            name: body.name,
            email: body.email,
            phone: body.phone,
            message: body.message || "",
            type: body.type,
            status: 'pending',
            
            // Optional fields for registration
            role: body.role,
            firmName: body.firmName,
            address: body.address,
            website: body.website,
            adminName: body.adminName,
            adminEmail: body.adminEmail,
            adminPhone: body.adminPhone,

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
        console.error("Failed to submit inquiry:", error);
        return NextResponse.json(
            { error: "Internal server error." },
            { status: 500 }
        );
    }
}