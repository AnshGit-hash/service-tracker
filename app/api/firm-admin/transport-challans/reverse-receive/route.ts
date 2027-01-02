import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { DecodedToken } from "@/lib/models/user.model";
import { reverseReceivedTransportChallanItem } from "@/lib/services/transportChallan.service";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm info missing" }, { status: 403 });
        }

        const body = await request.json();
        const challanId = String(body?.challanId || "").trim();
        const serialNumber = String(body?.serialNumber || "").trim();
        const reason = String(body?.reason || "").trim();

        if (!challanId || !serialNumber) {
            return NextResponse.json(
                { error: "challanId and serialNumber are required." },
                { status: 400 }
            );
        }

        await reverseReceivedTransportChallanItem({
            firmId: token.firmId,
            userId: token.id,
            challanId,
            serialNumber,
            reason,
        });

        return NextResponse.json({ message: "Received entry reversed successfully." });
    } catch (err: any) {
        if (err instanceof HttpError) return errorResponse(err);
        return NextResponse.json(
            { error: err?.message || "Failed to reverse received entry." },
            { status: 500 }
        );
    }
};

// Strictly limited to firm admin per requirement.
export const POST = withAuth(postHandler, ["firmAdmin"]);
