import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { handleRegistration } from "@/lib/services/register.service";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

const postHandler = async (request: NextRequest) => {
    try {
        const body = await request.json();
        const { inquiryId, ...registrationData } = body;

        if (!inquiryId) {
            return NextResponse.json({ error: "Inquiry ID is required." }, { status: 400 });
        }

        // 1. Create the account (User + Firm + Optional Payment)
        await handleRegistration(registrationData);

        // 2. Mark the inquiry as resolved
        const { db } = await connectToDatabase();
        await db.collection('inquiries').updateOne(
            { _id: new ObjectId(inquiryId) },
            {
                $set: {
                    status: 'resolved',
                    updatedAt: new Date(),
                    resolutionNote: 'Account created via Admin Dashboard'
                }
            }
        );

        return NextResponse.json({ message: "Registration approved and account created successfully." }, { status: 201 });
    } catch (error: any) {
        console.error("Approval failed:", error);
        return NextResponse.json({ error: error.message || "An internal server error occurred." }, { status: 409 });
    }
};

// Previously had no auth check at all — any caller, authenticated or not,
// could create a firm + admin account for free. Master-admin-only, matching
// every sibling route in this directory.
export const POST = withAuth(postHandler, ['masterAdmin']);
