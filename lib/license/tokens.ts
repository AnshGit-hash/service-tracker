// lib/license/tokens.ts
// The two other signed objects besides the license (docs/ARCHITECTURE.md P2.10.7, P2.10.8): the 48-hour owner-recovery token
// and the revocation-status answer. Pure: schemas and offline checks that the install runs. Signing lives in `issuer.ts`.

import { z } from "zod";
import { JWS_TYP } from "./format";
import { hostName, lidString } from "./schema-parts";
import { normaliseHost } from "./verify";
import { verifySignedToken } from "./verify-token";

export const RECOVERY_TTL_SECONDS = 48 * 60 * 60;

export const recoveryPayloadSchema = z
    .object({
        lid: lidString,
        domain: hostName,
        purpose: z.literal("owner-recovery"),
        /** Seconds since the epoch. */
        iat: z.number().int().min(0),
        exp: z.number().int().min(0),
        nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    })
    .strict()
    .refine((p) => p.exp > p.iat && p.exp - p.iat <= RECOVERY_TTL_SECONDS, "a recovery token lives at most 48 hours");

export type RecoveryPayload = z.infer<typeof recoveryPayloadSchema>;

/** Reason codes of `POST /api/license/recover` (API.md L4). */
export type RecoveryFailureReason = "BAD_SIGNATURE" | "WRONG_LICENSE" | "WRONG_DOMAIN" | "EXPIRED" | "USED";

export interface RecoveryContext {
    installedLid: string;
    licensedDomains: readonly string[];
    /** Host of the request that redeems the token. */
    requestHost: string | null | undefined;
    now: Date;
    usedNonces: readonly string[];
}

/**
 * Offline check of a recovery token on the install (P2.10.7): signature and type, license, domain, expiry, single use.
 * The caller then resets the owner's password, stores `payload.nonce` and audits `recovery.redeem`.
 */
export function verifyRecoveryToken(
    token: string,
    context: RecoveryContext,
): { ok: true; payload: RecoveryPayload } | { ok: false; reason: RecoveryFailureReason } {
    const result = verifySignedToken(token.replace(/\s+/g, ""), JWS_TYP.recovery, recoveryPayloadSchema);
    if (!result.ok) return { ok: false, reason: "BAD_SIGNATURE" };
    const p = result.payload;
    if (p.lid !== context.installedLid) return { ok: false, reason: "WRONG_LICENSE" };
    const host = normaliseHost(context.requestHost);
    if (!context.licensedDomains.includes(p.domain) || host !== p.domain) return { ok: false, reason: "WRONG_DOMAIN" };
    if (context.now.getTime() >= p.exp * 1000) return { ok: false, reason: "EXPIRED" };
    if (context.usedNonces.includes(p.nonce)) return { ok: false, reason: "USED" };
    return { ok: true, payload: p };
}

export const revocationPayloadSchema = z
    .object({
        lid: lidString,
        seq: z.number().int().min(1),
        status: z.enum(["active", "revoked", "superseded", "unknown"]),
        checkedAt: z.string().datetime(),
    })
    .strict();

export type RevocationPayload = z.infer<typeof revocationPayloadSchema>;

/**
 * Accepts a revocation answer only if the signature is valid, the `lid` matches and `checkedAt` is within 24 h of `now`
 * (P2.10.8). Anything else returns `null`, and the caller changes nothing.
 */
export function verifyRevocationToken(token: string, installedLid: string, now: Date, installedSeq?: number): RevocationPayload | null {
    const result = verifySignedToken(token.trim(), JWS_TYP.revocation, revocationPayloadSchema);
    if (!result.ok || result.payload.lid !== installedLid) return null;
    if (installedSeq !== undefined && result.payload.seq !== installedSeq) return null; // an answer about another version says nothing about this one
    return Math.abs(now.getTime() - Date.parse(result.payload.checkedAt)) <= 24 * 60 * 60 * 1000 ? result.payload : null;
}
