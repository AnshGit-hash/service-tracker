import { NextResponse } from "next/server";
import { OnSiteFlowError } from "@/lib/services/onSiteParts.service";

/** Runs an on-site flow action: its outcome is the JSON body, a problem the caller can fix is a 400, anything else a 500. */
export async function onSiteFlow(action: () => Promise<unknown>, status = 200) {
    try {
        const result = await action();
        return NextResponse.json({ success: true, ...(result && typeof result === "object" ? result : {}) }, { status });
    } catch (error: any) {
        if (error instanceof OnSiteFlowError) return NextResponse.json({ error: error.message }, { status: 400 });
        console.error("On-site flow failed:", error);
        return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
    }
}
