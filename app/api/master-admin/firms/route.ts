import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getAllFirms } from "@/lib/services/firm.service";
import { summarizeFirms } from "@/lib/services/plan.service";

const getHandler = async () => {
    try {
        const firms = await getAllFirms();
        const summaries = await summarizeFirms(firms.map((firm) => firm.id));
        return NextResponse.json(firms.map((firm) => ({ ...firm, ...summaries.get(firm.id) })));
    } catch (err) {
        console.error("Failed to list firms:", err instanceof Error ? err.message : "unknown error");
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
