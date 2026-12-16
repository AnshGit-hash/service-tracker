import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { updateAdmin } from "@/lib/services/owner.service";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        return NextResponse.json(await updateAdmin(token, params.id, await readJsonObject(request)));
    } catch (error) {
        return errorResponse(error, "Failed to update the firm admin.");
    }
};

export const PUT = withAuth(putHandler, ["owner"]);
