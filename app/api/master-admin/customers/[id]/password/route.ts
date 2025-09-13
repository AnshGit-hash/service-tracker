import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateCustomerPassword } from "@/lib/services/customer.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const { password } = await request.json();
        if (!password) {
            return NextResponse.json({ error: "Password is required." }, { status: 400 });
        }
        await updateCustomerPassword(id, password);
        return NextResponse.json({ message: "Customer password updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to update customer password:", err);
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['masterAdmin']);
