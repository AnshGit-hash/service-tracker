import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/security/validation";
import { setupLicense, setupRoute } from "@/lib/services/setup.service";

// Step 1. The key is verified offline (signature, edition, domain); nothing is sent to the Founder.
export const POST = setupRoute(async (request) => NextResponse.json(await setupLicense(await readJsonObject(request))));
