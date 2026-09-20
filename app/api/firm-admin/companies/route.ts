import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getCompaniesByFirm, createCompany } from "@/lib/services/company.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const companies = await getCompaniesByFirm(token.firmId);
        return NextResponse.json(companies);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm information is missing." }, { status: 403 });
        }
        const body = await request.json();
        if (!body.name) {
            return NextResponse.json({ error: "Company name is required." }, { status: 400 });
        }
        const newCompany = await createCompany({ ...body, firmId: token.firmId });
        return NextResponse.json({ ...newCompany, id: newCompany._id.toString() }, { status: 201 });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        if (errorMessage.includes("already added")) {
            return NextResponse.json({ error: errorMessage }, { status: 409 });
        }
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], ['companies', 'service-requests']);
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'companies');
