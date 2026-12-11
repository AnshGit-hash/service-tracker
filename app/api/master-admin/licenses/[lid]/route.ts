import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getLicense } from "@/lib/services/licenseIssuer.service";
import { errorResponse } from "@/lib/services/planHttp";

const getHandler = async (_request: Request, _token: unknown, { params }: { params: { lid: string } }) => {
    try {
        return NextResponse.json(await getLicense(params.lid));
    } catch (err) {
        return errorResponse(err, "get license");
    }
};

export const GET = withAuth(getHandler as never, ["masterAdmin"]);
