import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getUsage } from "@/lib/entitlements/limits";
import type { DecodedToken } from "@/lib/models/user.model";

/** Usage against every plan limit of the signed-in firm (docs/API.md L1). Counts are computed on request. */
const getHandler = async (_request: Request, token: DecodedToken) => {
    try {
        if (!token.firmId) return NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 });
        return NextResponse.json({ usage: await getUsage(token.firmId) });
    } catch (error) {
        console.error("Failed to compute usage:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["firmAdmin"]);
