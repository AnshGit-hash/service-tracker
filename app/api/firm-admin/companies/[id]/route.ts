import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateCompany } from "@/lib/services/company.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const { id } = params;
        const body = await request.json();
        if (!body.name || !body.email) {
            return NextResponse.json({ error: "Company name and email are required." }, { status: 400 });
        }

        await updateCompany(id, token.firmId, body);
        return NextResponse.json({ message: "Company updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const PUT = withAuth(putHandler, ['firmAdmin', 'employee'], 'companies');
