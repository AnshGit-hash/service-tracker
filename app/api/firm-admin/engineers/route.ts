import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createEngineer, getEngineersByFirm } from "@/lib/services/engineer.service";

export const GET = withAuth(async (request, token) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm ID not found in token." }, { status: 400 });
        }
        const engineers = await getEngineersByFirm(token.firmId);
        return NextResponse.json(engineers);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'masterAdmin']);

export const POST = withAuth(async (request, token) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm ID not found in token." }, { status: 400 });
        }
        const body = await request.json();
        const newEngineer = await createEngineer(body, token.firmId);
        return NextResponse.json(newEngineer, { status: 201 });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin']);