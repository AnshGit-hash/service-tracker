import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateEmployeePassword } from "@/lib/services/employee.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const { password } = await request.json();

        if (!password) {
            return NextResponse.json({ error: "Password is required." }, { status: 400 });
        }

        await updateEmployeePassword(id, token.firmId, password);
        return NextResponse.json({ message: "Employee password updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin']);
