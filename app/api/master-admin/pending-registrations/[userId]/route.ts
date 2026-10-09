import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, readJsonObject, requireObjectId } from "@/lib/security/validation";
import { approvePendingRegistration, rejectPendingRegistration } from "@/lib/services/registrationApproval.service";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { userId: string } }) => {
    try {
        const userId = requireObjectId(params.userId, "User id");
        const masterAdminId = requireObjectId(token.id, "Master admin id");
        const body = await readJsonObject(request);

        if (body.action === "approve") return NextResponse.json(await approvePendingRegistration(userId, masterAdminId, body));
        if (body.action === "reject") return NextResponse.json(await rejectPendingRegistration(userId, masterAdminId, body));
        throw new HttpError("action must be 'approve' or 'reject'.", 400);
    } catch (error) {
        return errorResponse(error);
    }
};

export const POST = withAuth(postHandler, ["masterAdmin"]);
