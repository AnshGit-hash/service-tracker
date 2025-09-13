import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateEmployeeStatus } from "@/lib/services/employee.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const { status } = await request.json();

        if (!status || !['active', 'inactive'].includes(status)) {
            return NextResponse.json({ error: "A valid status ('active' or 'inactive') is required." }, { status: 400 });
        }

        await updateEmployeeStatus(id, token.firmId, status);
        return NextResponse.json({ message: `Employee status updated to ${status}.` });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin']);
