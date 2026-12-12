// lib/license/instance-cert.ts
// The instance certificate (docs/ARCHITECTURE.md P2.10.1): a public subset of the license that is safe to serve to anyone
// (`/api/instance`, mobile connect). It is signed by the same key, with its own `typ`. No secrets.

import { z } from "zod";
import { JWS_TYP } from "./format";
import { verifySignedToken, type VerifySignedResult } from "./verify-token";
import { dateString, domainList, lidString } from "./schema-parts";

export const instanceCertSchema = z
    .object({
        v: z.literal(1),
        lid: lidString,
        seq: z.number().int().min(1),
        edition: z.enum(["saas", "single-firm"]),
        domains: domainList,
        firmName: z.string().min(1).max(200),
        whiteLabel: z.boolean(),
        issuedAt: dateString,
    })
    .strict();

export type InstanceCertPayload = z.infer<typeof instanceCertSchema>;

/** Verifies an instance-certificate token (signature, kid, typ, schema). */
export function verifyInstanceCert(token: string): VerifySignedResult<InstanceCertPayload> {
    return verifySignedToken(token, JWS_TYP.instance, instanceCertSchema);
}

/**
 * The SaaS instance certificate from env `SMARTCARE_INSTANCE_CERT` (lid "SAAS", domains ["smarttcare.com"]).
 * Returns `null` when it is unset or fails verification: callers then serve no certificate rather than an unverified one.
 */
export function loadSaasInstanceCert(): InstanceCertPayload | null {
    const token = process.env.SMARTCARE_INSTANCE_CERT?.replace(/\s+/g, "");
    if (!token) return null;
    const result = verifyInstanceCert(token);
    return result.ok && result.payload.edition === "saas" ? result.payload : null;
}
