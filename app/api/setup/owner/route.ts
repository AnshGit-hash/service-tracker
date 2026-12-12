import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/security/validation";
import { setupOwner, setupRoute } from "@/lib/services/setup.service";

// Step 3: creates the one owner. A second call is 409 OWNER_EXISTS.
export const POST = setupRoute(async (request) => NextResponse.json(await setupOwner(await readJsonObject(request))));
