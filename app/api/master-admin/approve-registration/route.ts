import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { handleRegistration } from "@/lib/services/register.service";
import { connectToDatabase } from "@/lib/mongodb";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject, requireObjectId } from "@/lib/security/validation";

const postHandler = async (request: NextRequest) => {
    try {
        const body = await readJsonObject(request);
        const { inquiryId, ...registrationData } = body;
        const inquiryObjectId = requireObjectId(inquiryId, "Inquiry ID");

        // 1. Create the account (User + Firm + Optional Payment). Only a master admin reaches this route,
        // so the account is created active and the subscription length / initial payment are honoured.
        await handleRegistration(registrationData, { privileged: true });

        // 2. Mark the inquiry as resolved
        const { db } = await connectToDatabase();
        await db.collection('inquiries').updateOne(
            { _id: inquiryObjectId },
            {
                $set: {
                    status: 'resolved',
                    updatedAt: new Date(),
                    resolutionNote: 'Account created via Admin Dashboard'
                }
            }
        );

        return NextResponse.json({ message: "Registration approved and account created successfully." }, { status: 201 });
    } catch (error) {
        return errorResponse(error, "An internal server error occurred.");
    }
};

// Previously had no auth check at all — any caller, authenticated or not,
// could create a firm + admin account for free. Master-admin-only, matching
// every sibling route in this directory.
export const POST = withAuth(postHandler, ['masterAdmin']);
