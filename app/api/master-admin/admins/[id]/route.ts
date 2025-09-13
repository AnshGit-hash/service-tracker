import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateFirmAdmin } from "@/lib/services/firm.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const body = await request.json();
        if (!body.name || !body.email) {
            return NextResponse.json({ error: "Admin name and email are required." }, { status: 400 });
        }
        await updateFirmAdmin(id, body);
        return NextResponse.json({ message: "Admin updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update admin:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['masterAdmin']);
