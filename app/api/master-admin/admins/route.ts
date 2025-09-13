import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getAllFirmAdmins } from "@/lib/services/firm.service";

const getHandler = async (request: NextRequest) => {
    try {
        const admins = await getAllFirmAdmins();
        return NextResponse.json(admins);
    } catch (err) {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
