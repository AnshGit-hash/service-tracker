import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateAnyUserPassword } from "@/lib/services/passwordReset.service";
import { DecodedToken } from "@/lib/models/user.model";

const putHandler = async (
    request: NextRequest,
    _token: DecodedToken,
    { params }: { params: { id: string } }
) => {
    try {
        const { password } = await request.json();
        if (!password) {
            return NextResponse.json({ error: "Password is required." }, { status: 400 });
        }
        const result = await updateAnyUserPassword(params.id, password);
        return NextResponse.json(result);
    } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to update password.";
        const status = message.includes("not found") ? 404 : 400;
        return NextResponse.json({ error: message }, { status });
    }
};

export const PUT = withAuth(putHandler, ["masterAdmin"]);
