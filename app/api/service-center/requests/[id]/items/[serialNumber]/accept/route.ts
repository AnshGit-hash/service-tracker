import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { acceptProductForService } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { requireString } from "@/lib/security/validation";

const putHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string, serialNumber: string } }) => {
    try {
        await acceptProductForService(
            requireString(params.id, "Request id", 24),
            requireString(params.serialNumber, "Serial number", 120),
            token.id
        );

        return NextResponse.json({ message: "Product accepted successfully." });

    } catch (err) {
        return errorResponse(err);
    }
};

export const PUT = withAuth(putHandler, ['service-center']);
