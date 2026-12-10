// lib/services/planHttp.ts
// Error type and HTTP mapping shared by the master-admin plan, entitlement, audit and provider routes.

import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isEntitlementError } from "@/lib/entitlements/errors";

/** A refusal with a status and a JSON body (`{ error, ...extra }`). */
export class PlanError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly extra: Record<string, unknown> = {},
    ) {
        super(message);
        this.name = "PlanError";
    }

    toBody(): Record<string, unknown> {
        return { error: this.message, ...this.extra };
    }
}

/** 400 `{ error, code: "VALIDATION", fields }` with one message per offending path. */
export function validationError(error: ZodError): PlanError {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) fields[issue.path.join(".") || "body"] ??= issue.message;
    return new PlanError(400, "Invalid request.", { code: "VALIDATION", fields });
}

/** Known refusals keep their status and body. Anything else is logged (message only) and answered with a plain 500. */
export function errorResponse(err: unknown, context: string): NextResponse {
    if (isEntitlementError(err)) return NextResponse.json(err.toBody(), { status: err.status });
    if (err instanceof PlanError) return NextResponse.json(err.toBody(), { status: err.status });
    if (err instanceof ZodError) {
        const refusal = validationError(err);
        return NextResponse.json(refusal.toBody(), { status: refusal.status });
    }
    console.error(`[entitlements] ${context} failed:`, err instanceof Error ? err.message : "unknown error");
    return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
}

/** Malformed JSON body. */
export async function readJson(request: { json(): Promise<unknown> }): Promise<unknown> {
    try {
        return await request.json();
    } catch {
        throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { body: "Body must be valid JSON." } });
    }
}
