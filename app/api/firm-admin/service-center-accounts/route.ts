import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { createServiceCenterAccount } from "@/lib/services/serviceCenterAccount.service";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        return NextResponse.json(await createServiceCenterAccount(token, await readJsonObject(request)), { status: 201 });
    } catch (error) {
        return errorResponse(error, "Failed to create the service center login.");
    }
};

export const POST = withAuth(postHandler, ["firmAdmin"]);
