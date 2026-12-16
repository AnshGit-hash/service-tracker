import { isEntitlementError } from "@/lib/entitlements/errors";
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateEmployeeDetails } from "@/lib/services/employee.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 });
        }
        const { id } = params;
        const body = await request.json();

        if (!body.name || !body.email) {
            return NextResponse.json({ error: "Employee name and email are required." }, { status: 400 });
        }

        await updateEmployeeDetails(id, token.firmId, body);
        return NextResponse.json({ message: "Employee updated successfully." });
    } catch (err) {
        if (isEntitlementError(err)) return NextResponse.json(err.toBody(), { status: err.status });
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin']);
