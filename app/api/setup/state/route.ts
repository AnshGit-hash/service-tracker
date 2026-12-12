import { NextResponse } from "next/server";
import { getSetupState, setupRoute } from "@/lib/services/setup.service";

// No setup code needed: the wizard page asks this first. 404 once setup is complete, and in SaaS.
export const GET = setupRoute(async () => NextResponse.json(await getSetupState(), { headers: { "Cache-Control": "no-store" } }), { open: true });
