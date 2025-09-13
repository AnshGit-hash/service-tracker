import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateFirmAdminStatus } from "@/lib/services/firm.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const { status } = await request.json();
        if (!status || !['active', 'inactive'].includes(status)) {
            return NextResponse.json({ error: "A valid status ('active' or 'inactive') is required." }, { status: 400 });
        }
        await updateFirmAdminStatus(id, status);
        return NextResponse.json({ message: `Admin status updated to ${status}.` });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update admin status:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['masterAdmin']);
