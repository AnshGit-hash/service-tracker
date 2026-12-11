// lib/license/verify-token.ts
// Generic verification of one signed compact JWS (EdDSA), shared by the license, the instance certificate and (later) the
// recovery and revocation tokens. Node's built-in crypto only. Pure.

import { createPublicKey, verify, type KeyObject } from "node:crypto";
import type { ZodType, ZodTypeDef } from "zod";
import { decodeCompactJws, type JwsTyp } from "./format";
import { trustedPublicKeys } from "./trusted-keys";

/** Reasons a signed token can fail on its own. Wrong typ, wrong alg and schema failures are all MALFORMED: it is not that object. */
export type TokenFailureReason = "MALFORMED" | "UNKNOWN_KEY" | "BAD_SIGNATURE";

export type VerifySignedResult<T> =
    | { ok: true; payload: T; kid: string }
    | { ok: false; reason: TokenFailureReason; detail?: string };

const keyCache = new Map<string, KeyObject>();

function importKey(pem: string): KeyObject | null {
    const cached = keyCache.get(pem);
    if (cached) return cached;
    try {
        const key = createPublicKey(pem);
        if (key.asymmetricKeyType !== "ed25519") return null;
        keyCache.set(pem, key);
        return key;
    } catch {
        return null;
    }
}

function fail<T>(reason: TokenFailureReason, detail?: string): VerifySignedResult<T> {
    return { ok: false, reason, detail };
}

/**
 * Order of checks: structure, header (`alg` must be exactly EdDSA, `typ` must match), `kid` trusted, signature, and only then
 * the payload is parsed and validated against `schema`. The payload is never interpreted before its signature is verified.
 */
export function verifySignedToken<T>(token: string, typ: JwsTyp, schema: ZodType<T, ZodTypeDef, unknown>): VerifySignedResult<T> {
    const decoded = decodeCompactJws(token);
    if (!decoded) return fail("MALFORMED", "not a compact JWS");

    const header = decoded.headerJson as Record<string, unknown> | null;
    if (!header || typeof header !== "object" || Array.isArray(header)) return fail("MALFORMED", "bad header");
    const extra = Object.keys(header).filter((k) => k !== "alg" && k !== "kid" && k !== "typ");
    if (extra.length > 0) return fail("MALFORMED", "unexpected header field");
    if (header.alg !== "EdDSA") return fail("MALFORMED", "alg must be EdDSA");
    if (header.typ !== typ) return fail("MALFORMED", "wrong token type");
    if (typeof header.kid !== "string" || header.kid.length === 0 || header.kid.length > 64) return fail("MALFORMED", "bad kid");

    const keys = trustedPublicKeys();
    const pem = Object.prototype.hasOwnProperty.call(keys, header.kid) ? keys[header.kid] : undefined;
    if (!pem) return fail("UNKNOWN_KEY", "kid is not trusted by this build");
    const key = importKey(pem);
    if (!key) return fail("UNKNOWN_KEY", "trusted key could not be loaded");

    if (!verify(null, decoded.signingInput, key, decoded.signature)) return fail("BAD_SIGNATURE");

    let json: unknown;
    try {
        json = JSON.parse(decoded.payloadBytes.toString("utf8"));
    } catch {
        return fail("MALFORMED", "payload is not JSON");
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return fail("MALFORMED", `payload: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
    }
    return { ok: true, payload: parsed.data, kid: header.kid };
}
