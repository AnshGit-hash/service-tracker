import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { setInquiryStatus } from "@/lib/services/inquiry.service";

const putHandler = async (request: NextRequest, _token: unknown, { params }: { params: { id: string } }) => {
    try {
        const body = await readJsonObject(request);
        await setInquiryStatus(params.id, body.status);
        return NextResponse.json({ message: "Inquiry updated." });
    } catch (error) {
        return errorResponse(error, "Failed to update the inquiry.");
    }
};

export const PUT = withAuth(putHandler, ["firmAdmin"]);
