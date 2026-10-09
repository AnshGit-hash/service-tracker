import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { findServiceRequestBySerialNumber } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError, requireString } from "@/lib/security/validation";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { searchParams } = new URL(request.url);
        const serialNumber = searchParams.get('serialNumber');
        if (!serialNumber) throw new HttpError("Serial number is required.", 400);

        const requestData = await findServiceRequestBySerialNumber(requireString(serialNumber, "Serial number", 120), token.id);
        if (!requestData) {
            return NextResponse.json({ error: "Service request not found for this serial number." }, { status: 404 });
        }
        return NextResponse.json(requestData);
    } catch (err) {
        return errorResponse(err, "Failed to fetch service request.");
    }
};

export const GET = withAuth(getHandler, ['service-center']);
