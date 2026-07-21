import { NextResponse } from "next/server";
import { lookupPasswordResetAccounts } from "@/lib/services/passwordReset.service";

export async function POST(request: Request) {
    try {
        const { identifier } = await request.json();
        if (!identifier || typeof identifier !== "string") {
            return NextResponse.json({ error: "Identifier is required." }, { status: 400 });
        }

        const result = await lookupPasswordResetAccounts(identifier.trim());
        return NextResponse.json(result);
    } catch (error) {
        const message = error instanceof Error ? error.message : "Lookup failed.";
        return NextResponse.json({ error: message }, { status: 400 });
    }
}
