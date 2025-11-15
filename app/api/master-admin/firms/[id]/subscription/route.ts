// app/api/master-admin/firms/[id]/subscription/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
// --- MODIFIED: Import the updated function ---
import { updateFirmSubscriptionDetails } from "@/lib/services/firm.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        // --- MODIFIED: Expect expiry date, enableWhatsApp, and accessibleTallyCollections ---
        const { subscriptionTier, subscriptionExpiryDate, enableWhatsApp, accessibleTallyCollections } = await request.json();

        if (!subscriptionTier || !['basic', 'advanced'].includes(subscriptionTier)) {
            return NextResponse.json({ error: "A valid subscription tier ('basic' or 'advanced') is required." }, { status: 400 });
        }

        // --- MODIFIED: Validate and parse expiry date ---
        let expiryDate: Date | null = null;
        if (subscriptionExpiryDate) {
            expiryDate = new Date(subscriptionExpiryDate);
            if (isNaN(expiryDate.getTime())) {
                return NextResponse.json({ error: "Invalid subscription expiry date format." }, { status: 400 });
            }
        }
        
        // --- NEW: Validate accessibleTallyCollections ---
        if (accessibleTallyCollections && !Array.isArray(accessibleTallyCollections)) {
             return NextResponse.json({ error: "accessibleTallyCollections must be an array." }, { status: 400 });
        }
        // --- END NEW ---


        // --- MODIFIED: Call the updated service function ---
        await updateFirmSubscriptionDetails(
            id, 
            subscriptionTier, 
            expiryDate, 
            enableWhatsApp,
            accessibleTallyCollections // Pass the new value
        );
        return NextResponse.json({ message: "Firm subscription details updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update firm subscription details:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['masterAdmin']);