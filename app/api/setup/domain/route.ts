import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/security/validation";
import { setupDomain, setupRoute } from "@/lib/services/setup.service";

// Step 2: APP_PUBLIC_URL must be one of the licensed domains.
export const POST = setupRoute(async (request) => NextResponse.json(await setupDomain(await readJsonObject(request))));
