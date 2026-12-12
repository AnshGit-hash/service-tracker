import { NextResponse } from "next/server";
import { HttpError } from "@/lib/security/validation";
import type { IntegrationKind } from "@/lib/services/ownerSettings.service";
import { setupRoute, setupTest } from "@/lib/services/setup.service";

const KINDS: IntegrationKind[] = ["whatsapp", "email", "storage"];

// Always 200 with `{ ok, detail }`. The detail never holds a secret.
export const POST = setupRoute(async (request, { params }) => {
    const { kind: requested } = await params;
    const kind = KINDS.find((candidate) => candidate === requested);
    if (!kind) throw new HttpError("Not found.", 404);
    const body = await request.json().catch(() => ({}));
    return NextResponse.json(await setupTest(kind, body?.to));
});
