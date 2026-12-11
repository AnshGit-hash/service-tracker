import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import type { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { HttpError } from "@/lib/security/validation";
import { testIntegration, type IntegrationKind } from "@/lib/services/ownerSettings.service";

const KINDS: IntegrationKind[] = ["whatsapp", "email", "storage"];

// Body `{ to? }` (a mobile number or an email address). Always 200 with `{ ok, detail }`; the detail never holds a secret.
const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { kind: string } }) => {
    try {
        const kind = KINDS.find((candidate) => candidate === params.kind);
        if (!kind) throw new HttpError("Not found.", 404);
        const body = await request.json().catch(() => ({}));
        return NextResponse.json(await testIntegration(kind, body?.to, token.id));
    } catch (error) {
        return errorResponse(error, "The test could not be run.");
    }
};

export const POST = withAuth(postHandler, ["owner"]);
