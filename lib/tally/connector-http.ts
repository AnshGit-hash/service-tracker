// lib/tally/connector-http.ts
// What both connector endpoints do before their own work: find the connection the token belongs to, check that the firm may
// use Tally Billing, and count the call. A connector is not a signed-in user: it has no session, no cookie and no role, only
// its `Authorization: Bearer tly_…` token, so `withAuth` is not used and CSRF does not apply.

import { NextResponse } from "next/server";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { authenticateConnector, type TallyConnectionDoc } from "@/lib/services/tallyConnector.service";

export type ConnectorGate = { conn: TallyConnectionDoc; refusal?: undefined } | { conn?: undefined; refusal: NextResponse };

/**
 * `route` is the API path, `perMinute` the calls one connector may make in a minute (it checks in once a minute and pushes a
 * few hundred batches in a first import). A 401 stops the connector's pass; any other refusal is logged there and tried again.
 */
export async function connectorGate(request: Request, route: string, perMinute: number): Promise<ConnectorGate> {
    const conn = await authenticateConnector(request);
    if (!conn) return { refusal: NextResponse.json({ error: "Invalid or revoked connector token" }, { status: 401 }) };
    await enforceRateLimits([{ scope: `tally-connector:${route}`, subject: conn._id.toString(), limit: perMinute, windowSeconds: 60 }], "Too many requests from this connector. It will try again.");
    const refusal = await guardPublic({ firmId: conn.firmId.toString(), route, method: request.method, module: "tally-billing", write: true });
    return refusal ? { refusal } : { conn };
}

/** The body of a connector call as an object, or a 4xx when it is too big or not JSON. */
export async function readConnectorBody(request: Request, maxBytes: number): Promise<{ body: Record<string, unknown>; refusal?: undefined } | { body?: undefined; refusal: NextResponse }> {
    const tooBig = () => ({ refusal: NextResponse.json({ error: `Batch too large (${Math.round(maxBytes / 1024 / 1024)} MB max)` }, { status: 413 }) });
    if (Number(request.headers.get("content-length") || 0) > maxBytes) return tooBig();
    const text = await request.text();
    if (Buffer.byteLength(text) > maxBytes) return tooBig();
    try {
        const parsed: unknown = JSON.parse(text || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
        return { body: parsed as Record<string, unknown> };
    } catch {
        return { refusal: NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 }) };
    }
}
