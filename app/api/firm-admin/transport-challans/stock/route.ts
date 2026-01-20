import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getServiceStock } from "@/lib/services/transportChallan.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        const stock = await getServiceStock(token.firmId);
        return NextResponse.json(stock);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee']);