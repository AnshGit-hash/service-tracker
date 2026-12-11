// lib/license/verify.ts
// Offline verification of a license file (docs/ARCHITECTURE.md P2.10.1, P2.10.3, P2.10.4, P2.10.5). Pure: no I/O, no clock,
// no database. The caller supplies what it knows about the install (installed lid, highest seq, public URL) as options.
//
// Order of checks and the reason code each produces:
//   file shape / header / payload schema / module dependencies   MALFORMED
//   kid not trusted                                              UNKNOWN_KEY
//   signature (license or certificate), certificate mismatch     BAD_SIGNATURE
//   edition is not the expected one                              WRONG_EDITION
//   lid differs from the installed lid                           WRONG_FIRM
//   seq lower than the installed highest seq                     OLDER_THAN_INSTALLED
//   host of the public URL is not in `domains`                   WRONG_DOMAIN
// The last three are "context" failures: the key itself is genuine, so the result also carries it in `verified`.

import { createHash } from "node:crypto";
import { z } from "zod";
import { validateModuleSet } from "@/lib/modules/access";
import { LIMIT_KEYS, MODULES, isModuleKey, type Edition, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import { JWS_TYP, parseLicenseFile } from "./format";
import { verifyInstanceCert, type InstanceCertPayload } from "./instance-cert";
import { dateString, domainList, lidString } from "./schema-parts";
import { verifySignedToken } from "./verify-token";

export type LicenseFailureReason =
    | "MALFORMED"
    | "BAD_SIGNATURE"
    | "UNKNOWN_KEY"
    | "WRONG_EDITION"
    | "WRONG_FIRM"
    | "OLDER_THAN_INSTALLED"
    | "WRONG_DOMAIN";

export const LICENSE_FAILURE_REASONS: readonly LicenseFailureReason[] = [
    "MALFORMED",
    "BAD_SIGNATURE",
    "UNKNOWN_KEY",
    "WRONG_EDITION",
    "WRONG_FIRM",
    "OLDER_THAN_INSTALLED",
    "WRONG_DOMAIN",
];

const limitValue = z.number().int().min(0).nullable(); // null = unlimited

export const licenseLimitsSchema = z
    .object(Object.fromEntries(LIMIT_KEYS.map((key) => [key, limitValue])) as Record<LimitKey, typeof limitValue>)
    .strict();

export const licenseContactSchema = z
    .object({ name: z.string().min(1).max(120), email: z.string().max(200).nullish(), phone: z.string().max(40).nullish() })
    .strict();

/** The signed license payload (P2.10.1). Strict: an unknown field makes the key MALFORMED. Module names are checked separately. */
export const licensePayloadSchema = z
    .object({
        v: z.literal(1),
        lid: lidString,
        seq: z.number().int().min(1),
        supersedes: z.number().int().min(1).nullish(),
        edition: z.enum(["saas", "single-firm"]),
        issuedAt: dateString,
        firm: z
            .object({
                legalName: z.string().min(1).max(200),
                contactName: z.string().max(120).nullish(),
                email: z.string().max(200).nullish(),
                phone: z.string().max(40).nullish(),
                address: z.string().max(400).nullish(),
            })
            .strict(),
        domains: domainList,
        hosting: z.enum(["self", "founder"]),
        modules: z
            .array(z.string().min(1).max(64))
            .max(100)
            .refine((list) => new Set(list).size === list.length, "duplicate module"),
        limits: licenseLimitsSchema,
        whiteLabel: z.boolean(),
        provider: licenseContactSchema.nullish(),
        updatesUntil: dateString,
        revocationCheck: z.boolean(),
        warnDays: z.number().int().min(0).max(90).default(7),
        directoryCode: z.string().regex(/^[A-Z0-9]{6}$/).nullish(),
    })
    .strict();

export type LicensePayload = z.infer<typeof licensePayloadSchema>;

/** A license whose signature, schema, edition and module rules all passed. */
export interface VerifiedLicense {
    payload: LicensePayload;
    /** Registry modules the key switches on (unknown names removed, US-015). */
    modules: ModuleKey[];
    /** Names in the key that this build does not know. Ignored safely. */
    ignoredModules: string[];
    /** All six limits; `null` = unlimited. */
    limits: Record<LimitKey, number | null>;
    instance: InstanceCertPayload;
    kid: string;
    /** sha-256 (hex) of the license token, for logs and the license page. Not a secret. */
    fingerprint: string;
    tokens: { licenseJws: string; instanceCertJws: string };
}

export interface VerifyOptions {
    /** Edition the build is. Default `single-firm` (the only edition that installs a license file). */
    expectedEdition?: Edition;
    /** Installed license id. When set, a key for another lid is WRONG_FIRM. */
    installedLid?: string | null;
    /** Highest `seq` ever installed. A lower `seq` is OLDER_THAN_INSTALLED. */
    installedHighestSeq?: number | null;
    /** `APP_PUBLIC_URL` (or just a host). When set, its host must be in `domains` (WRONG_DOMAIN). */
    appPublicUrl?: string | null;
}

export type VerifyResult =
    | { ok: true; license: VerifiedLicense }
    | { ok: false; reason: LicenseFailureReason; detail?: string; verified?: VerifiedLicense };

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Lower-case host without port, brackets or trailing dot. Accepts a URL (`https://a.b:3000/x`) or a bare host. `null` if empty. */
export function normaliseHost(input: string | null | undefined): string | null {
    if (!input) return null;
    let host = input.trim().toLowerCase();
    if (host.includes("://")) {
        try {
            host = new URL(host).host;
        } catch {
            return null;
        }
    } else {
        host = host.split("/")[0];
    }
    host = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.replace(/:\d+$/, "");
    host = host.replace(/\.$/, "");
    return host || null;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** True for `localhost`, `127.0.0.1`, `::1`: always allowed for health checks and SSH-tunnel administration (P2.10.4). */
export function isLoopbackHost(host: string | null | undefined): boolean {
    const h = normaliseHost(host);
    return h !== null && LOOPBACK_HOSTS.has(h);
}

/** Per-request host check (P2.10.4): the host is licensed or is a loopback address. */
export function isHostAllowed(domains: readonly string[], host: string | null | undefined): boolean {
    const h = normaliseHost(host);
    return h !== null && (domains.includes(h) || LOOPBACK_HOSTS.has(h));
}

/** Boot-time check (P2.10.4): the host of `APP_PUBLIC_URL` must be licensed. Loopback is NOT accepted here. */
export function isPublicUrlLicensed(domains: readonly string[], appPublicUrl: string | null | undefined): boolean {
    const h = normaliseHost(appPublicUrl);
    return h !== null && domains.includes(h);
}

function sameDomains(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

function certMatchesLicense(cert: InstanceCertPayload, license: LicensePayload): boolean {
    return (
        cert.lid === license.lid &&
        cert.seq === license.seq &&
        cert.edition === license.edition &&
        cert.whiteLabel === license.whiteLabel &&
        cert.issuedAt === license.issuedAt &&
        cert.firmName === license.firm.legalName &&
        sameDomains(cert.domains, license.domains)
    );
}

function fail(reason: LicenseFailureReason, detail?: string, verified?: VerifiedLicense): VerifyResult {
    return { ok: false, reason, detail, verified };
}

/**
 * Verifies a license file (the two-block text). See the header of this file for the order of checks.
 * Never throws. Changing any single character of the license or certificate token makes this fail.
 */
export function verifyLicenseText(text: string, options: VerifyOptions = {}): VerifyResult {
    const tokens = parseLicenseFile(text);
    if (!tokens) return fail("MALFORMED", "expected a license block and an instance certificate block");

    const licenseResult = verifySignedToken(tokens.licenseJws, JWS_TYP.license, licensePayloadSchema);
    if (!licenseResult.ok) return fail(licenseResult.reason, licenseResult.detail);
    const payload = licenseResult.payload;

    if (payload.edition !== (options.expectedEdition ?? "single-firm")) return fail("WRONG_EDITION", `key is for edition ${payload.edition}`);

    const certResult = verifyInstanceCert(tokens.instanceCertJws);
    if (!certResult.ok) return fail(certResult.reason, `instance certificate: ${certResult.detail ?? certResult.reason}`);
    if (!certMatchesLicense(certResult.payload, payload)) return fail("BAD_SIGNATURE", "instance certificate does not belong to this license");

    const known = payload.modules.filter((name): name is ModuleKey => isModuleKey(name) && MODULES[name].editions.includes(payload.edition));
    const flags = Object.fromEntries(known.map((key) => [key, true]));
    if (!validateModuleSet(flags).ok) return fail("MALFORMED", "module set breaks the dependency rules");

    const verified: VerifiedLicense = {
        payload,
        modules: known,
        ignoredModules: payload.modules.filter((name) => !known.includes(name as ModuleKey)),
        limits: payload.limits,
        instance: certResult.payload,
        kid: licenseResult.kid,
        fingerprint: sha256(tokens.licenseJws),
        tokens: { licenseJws: tokens.licenseJws, instanceCertJws: tokens.instanceCertJws },
    };

    if (options.installedLid && options.installedLid !== payload.lid) return fail("WRONG_FIRM", "key belongs to another license", verified);
    if (options.installedHighestSeq != null && payload.seq < options.installedHighestSeq) {
        return fail("OLDER_THAN_INSTALLED", `seq ${payload.seq} is lower than installed ${options.installedHighestSeq}`, verified);
    }
    if (options.appPublicUrl != null && !isPublicUrlLicensed(payload.domains, options.appPublicUrl)) {
        return fail("WRONG_DOMAIN", "APP_PUBLIC_URL host is not licensed", verified);
    }
    return { ok: true, license: verified };
}
