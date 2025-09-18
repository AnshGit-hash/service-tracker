import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getServiceCenterRequests } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.id) {
            return NextResponse.json({ error: "User information is missing." }, { status: 403 });
        }
        const serviceRequests = await getServiceCenterRequests(token.id);
        return NextResponse.json(serviceRequests);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to fetch service requests.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['service-center']);