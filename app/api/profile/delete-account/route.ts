import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { AccountDeletionError, deleteOwnAccount } from "@/lib/services/accountDeletion.service";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        // A master admin signed in "as" someone must not be able to delete that person's account.
        if (token.masterOverride) {
            return NextResponse.json({ error: "Accounts can't be deleted from a master-override session." }, { status: 403 });
        }
        const { password } = await request.json();
        if (typeof password !== "string" || !password) {
            return NextResponse.json({ error: "Enter your password to confirm." }, { status: 400 });
        }
        const result = await deleteOwnAccount(token.id, password);
        return NextResponse.json(result);
    } catch (err) {
        if (err instanceof AccountDeletionError) {
            return NextResponse.json({ error: err.message }, { status: err.statusCode });
        }
        return errorResponse(err, "Could not process the request.");
    }
};

export const POST = withAuth(postHandler, ["firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
