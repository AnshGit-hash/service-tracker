import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getIncomingChallans } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.id) {
            return NextResponse.json({ error: "User information is missing." }, { status: 403 });
        }
        const challans = await getIncomingChallans(token.id);
        return NextResponse.json(challans);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to fetch challans.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['service-center']);
