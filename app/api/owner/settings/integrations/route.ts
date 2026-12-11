import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { getIntegrationsStatus } from "@/lib/services/ownerSettings.service";

// Owner only, single-firm only (route table). Never returns a secret: only "set" / "not set" and the token's last 4.
const getHandler = async (_request: NextRequest) => {
    try {
        return NextResponse.json(await getIntegrationsStatus());
    } catch (error) {
        return errorResponse(error, "Failed to load integrations.");
    }
};

export const GET = withAuth(getHandler, ["owner"]);
