import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/security/validation";
import { setupIntegration, setupRoute } from "@/lib/services/setup.service";

// Step 5: the settings of the owner screen, or `{ skip: true }`.
export const PUT = setupRoute(async (request) => NextResponse.json(await setupIntegration("whatsapp", await readJsonObject(request))));
