// lib/brand-warranty/http.ts
// The wrapper every Brand Warranty route of the firm goes through: session, role and permission (withAuth), then the module check
// of brandActor, then the handler, with errors as `{ error }`.

import { NextResponse, type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { MODULE, brandActor, type Actor } from "@/lib/services/brandWarranty.service";

type Handler = (args: { request: NextRequest; actor: Actor; id: string; query: URLSearchParams }) => Promise<unknown>;

/** `admin`: only the firm admin (and owner). Otherwise also employees who have the Brand Warranty permission. */
export function brandRoute(handler: Handler, options: { admin?: boolean; status?: number } = {}) {
    return withAuth(
        async (request, token, context) => {
            try {
                const actor = await brandActor(token);
                const result = await handler({ request, actor, id: String(context.params?.id ?? ""), query: request.nextUrl.searchParams });
                return NextResponse.json(result, { status: options.status ?? 200 });
            } catch (error) {
                return errorResponse(error);
            }
        },
        options.admin ? ["firmAdmin"] : ["firmAdmin", "employee"],
        MODULE,
    );
}
