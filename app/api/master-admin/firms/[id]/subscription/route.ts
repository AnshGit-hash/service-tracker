import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateFirmSubscription } from "@/lib/services/firm.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const { subscriptionTier } = await request.json();

        if (!subscriptionTier || !['basic', 'advanced'].includes(subscriptionTier)) {
            return NextResponse.json({ error: "A valid subscription tier ('basic' or 'advanced') is required." }, { status: 400 });
        }

        await updateFirmSubscription(id, subscriptionTier);
        return NextResponse.json({ message: "Firm subscription updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update firm subscription:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['masterAdmin']);