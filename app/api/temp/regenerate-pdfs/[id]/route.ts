import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { regeneratePdfs } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const result = await regeneratePdfs(id, token.firmId);
        
        return NextResponse.json(result);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to regenerate PDFs:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

// This is a utility route, restricted to firm admins.
export const POST = withAuth(postHandler, ['firmAdmin']);
