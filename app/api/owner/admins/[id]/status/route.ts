import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { setAdminStatus } from "@/lib/services/owner.service";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const body = await readJsonObject(request);
        return NextResponse.json(await setAdminStatus(token, params.id, body.status));
    } catch (error) {
        return errorResponse(error, "Failed to change the firm admin's status.");
    }
};

export const PUT = withAuth(putHandler, ["owner"]);
