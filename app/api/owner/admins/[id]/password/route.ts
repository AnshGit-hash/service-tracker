import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";
import { resetAdminPassword } from "@/lib/services/owner.service";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        const body = await readJsonObject(request);
        await resetAdminPassword(token, params.id, body.password);
        return NextResponse.json({ message: "Password reset. The admin must change it at the next sign-in." });
    } catch (error) {
        return errorResponse(error, "Failed to reset the password.");
    }
};

export const PUT = withAuth(putHandler, ["owner"]);
