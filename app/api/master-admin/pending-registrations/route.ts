import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { listPendingRegistrations } from "@/lib/services/registrationApproval.service";

const getHandler = async (_request: NextRequest) => {
    try {
        return NextResponse.json(await listPendingRegistrations());
    } catch (error) {
        return errorResponse(error);
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
