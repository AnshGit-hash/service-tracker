import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { findServiceRequestBySerialNumber } from "@/lib/services/serviceCenter.service";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    const { searchParams } = new URL(request.url);
    const serialNumber = searchParams.get('serialNumber');

    if (!serialNumber) {
        return NextResponse.json({ error: "Serial number is required." }, { status: 400 });
    }

    try {
        const requestData = await findServiceRequestBySerialNumber(serialNumber);
        if (!requestData) {
            return NextResponse.json({ error: "Service request not found for this serial number." }, { status: 404 });
        }
        return NextResponse.json(requestData);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "Failed to fetch service request.", details: errorMessage }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['service-center']);