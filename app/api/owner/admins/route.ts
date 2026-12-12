import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { createAdmin, listAdmins } from "@/lib/services/owner.service";

const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        return NextResponse.json(await listAdmins(token));
    } catch (error) {
        return errorResponse(error, "Failed to load firm admins.");
    }
};

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        return NextResponse.json(await createAdmin(token, await readJsonObject(request)), { status: 201 });
    } catch (error) {
        return errorResponse(error, "Failed to create the firm admin.");
    }
};

export const GET = withAuth(getHandler, ["owner"]);
export const POST = withAuth(postHandler, ["owner"]);
