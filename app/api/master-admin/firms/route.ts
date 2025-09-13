import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getAllFirms } from "@/lib/services/firm.service";

const getHandler = async (request: NextRequest) => {
    try {
        const firms = await getAllFirms();
        return NextResponse.json(firms);
    } catch (err) {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
