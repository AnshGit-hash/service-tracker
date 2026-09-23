import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { getMyServiceRequests } from "@/lib/services/customer.service";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const requests = await getMyServiceRequests(token.id);
        return NextResponse.json(requests);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['customer']);
