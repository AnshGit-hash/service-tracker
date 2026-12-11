import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { listInquiries } from "@/lib/services/inquiry.service";

const getHandler = async () => {
    try {
        return NextResponse.json(await listInquiries());
    } catch (error) {
        return errorResponse(error, "Failed to fetch inquiries.");
    }
};

export const GET = withAuth(getHandler, ["firmAdmin"]);
