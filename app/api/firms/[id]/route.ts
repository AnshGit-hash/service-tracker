import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getFirmDetails } from "@/lib/services/firm.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const firm = await getFirmDetails(id);
        return NextResponse.json(firm);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error(`Failed to fetch firm details for ID ${params.id}:`, err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

// Any authenticated user can fetch details of a specific firm.
export const GET = withAuth(getHandler, ['masterAdmin', 'firmAdmin', 'employee', 'customer']);
