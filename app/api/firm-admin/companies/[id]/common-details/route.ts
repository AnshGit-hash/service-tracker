import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getCompanyCommonDetails, updateCompanyCommonDetails } from "@/lib/services/company.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const details = await getCompanyCommonDetails(id);
        return NextResponse.json(details);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const { id } = params;
        const { status, details } = await request.json();
        if (!status || !details) {
            return NextResponse.json({ error: "Status and details are required." }, { status: 400 });
        }
        await updateCompanyCommonDetails(id, status, details);
        return NextResponse.json({ message: "Common details updated successfully." });
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin', 'employee'], 'service-requests');
export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');
