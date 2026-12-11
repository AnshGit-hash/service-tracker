import { NextResponse } from "next/server";
import { setupHealth, setupRoute } from "@/lib/services/setup.service";

// Step 6.
export const GET = setupRoute(async () => NextResponse.json(await setupHealth()));
