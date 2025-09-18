import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getAllServiceCenters } from "@/lib/services/firm.service";

const getHandler = async (request: NextRequest) => {
    try {
        const serviceCenters = await getAllServiceCenters();
        return NextResponse.json(serviceCenters);
    } catch (err) {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);