import { NextResponse } from "next/server";
import { completeSetup, setupRoute } from "@/lib/services/setup.service";

// Step 7: needs a license, the owner and the firm. After this every /api/setup/* is 404.
export const POST = setupRoute(async () => NextResponse.json(await completeSetup()));
