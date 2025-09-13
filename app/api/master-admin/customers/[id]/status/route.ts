import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateCustomerStatus } from "@/lib/services/customer.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const { status } = await request.json();
        if (!status || !['active', 'inactive'].includes(status)) {
            return NextResponse.json({ error: "A valid status ('active' or 'inactive') is required." }, { status: 400 });
        }
        await updateCustomerStatus(id, status);
        return NextResponse.json({ message: `Customer status updated to ${status}.` });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update customer status:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['masterAdmin']);
