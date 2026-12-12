// lib/license/issuer.ts
// Issuing side of the license (docs/ARCHITECTURE.md P2.10.6): input validation, payload building, signing. Shared by the
// SaaS service (`licenseIssuer.service.ts`) and the offline CLI (`scripts/lic/sign-license.ts`), so both produce the same
// payload for the same input. It ships in single-firm bundles too, but without the private key it cannot sign anything.
//
// The private key is read ONLY from env `LICENSE_SIGNING_KEY` (PEM) or the file named by `LICENSE_SIGNING_KEY_FILE`.
// It is never stored, logged or returned.

import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { z, ZodError } from "zod";
import { ModuleDependencyError } from "@/lib/entitlements/errors";
import { validateModuleSet } from "@/lib/modules/access";
import { LIMITS, LIMIT_KEYS, MODULES, MODULE_KEYS, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import { formatLicenseFile, JWS_TYP, signCompactJws } from "./format";
import { RECOVERY_TTL_SECONDS, type RecoveryPayload, type RevocationPayload } from "./tokens";
import { trustedPublicKeys } from "./trusted-keys";
import { dateString, hostName } from "./schema-parts";
import { licenseContactSchema, licenseLimitsSchema, verifyLicenseText, type LicensePayload } from "./verify";

// ---- signing key ---------------------------------------------------------------------------------------------------------

/** No usable signing key on this server: env/file missing, unreadable, not Ed25519, or not matching the trusted public key. */
export class SigningKeyMissingError extends Error {
    constructor(message = "The license signing key is not configured.") {
        super(message);
        this.name = "SigningKeyMissingError";
    }
}

export interface SigningKey {
    privateKeyPem: string;
    kid: string;
}

/**
 * Reads the signing key. `kid` comes from `LICENSE_SIGNING_KID`, or is the only trusted key. The key must be Ed25519 and its
 * public half must equal the trusted public key for that `kid`, otherwise every issued license would fail on installs.
 */
export function loadSigningKey(): SigningKey {
    const file = process.env.LICENSE_SIGNING_KEY_FILE?.trim();
    let pem = process.env.LICENSE_SIGNING_KEY?.trim();
    if (!pem && file) {
        try {
            pem = readFileSync(file, "utf8").trim();
        } catch {
            throw new SigningKeyMissingError("The license signing key file could not be read.");
        }
    }
    if (!pem) throw new SigningKeyMissingError();
    pem = pem.replace(/\\n/g, "\n");

    const trusted = trustedPublicKeys();
    const kids = Object.keys(trusted);
    const kid = process.env.LICENSE_SIGNING_KID?.trim() || (kids.length === 1 ? kids[0] : "");
    if (!kid || !trusted[kid]) throw new SigningKeyMissingError("No trusted public key matches the signing key id.");
    try {
        const key = createPrivateKey(pem);
        if (key.asymmetricKeyType !== "ed25519") throw new Error("not ed25519");
        const derived = createPublicKey(key).export({ type: "spki", format: "der" });
        const expected = createPublicKey(trusted[kid]).export({ type: "spki", format: "der" });
        if (!derived.equals(expected)) throw new Error("mismatch");
    } catch {
        throw new SigningKeyMissingError("The license signing key is invalid or does not match the trusted public key.");
    }
    return { privateKeyPem: pem, kid };
}

// ---- input ---------------------------------------------------------------------------------------------------------------

const DIRECTORY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // 31 symbols, no 0 O 1 I L
const DIRECTORY_CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;

/** A 6-character company code from the 31-symbol alphabet with no look-alikes (P2.15-9). */
export function generateDirectoryCode(): string {
    const bytes = randomBytes(6);
    return Array.from(bytes, (b) => DIRECTORY_ALPHABET[b % DIRECTORY_ALPHABET.length]).join("");
}

const firmSchema = z
    .object({
        legalName: z.string().trim().min(1).max(200),
        contactName: z.string().trim().max(120).nullish(),
        email: z.string().trim().email().max(200).nullish(),
        phone: z.string().trim().max(40).nullish(),
        address: z.string().trim().max(400).nullish(),
    })
    .strict();

const moduleKeySchema = z.enum(MODULE_KEYS as [ModuleKey, ...ModuleKey[]]);

/** Body of `POST /api/master-admin/licenses` and of the offline CLI's input file (API.md L3). */
export const issueInputSchema = z
    .object({
        firm: firmSchema,
        domains: z.array(z.string().trim().toLowerCase().pipe(hostName)).min(1).max(20),
        hosting: z.enum(["self", "founder"]),
        modules: z.array(moduleKeySchema).max(MODULE_KEYS.length),
        limits: licenseLimitsSchema,
        updatesUntil: dateString,
        whiteLabel: z.boolean().default(false),
        /** On by default for NEW licenses (the Founder's decision). `reissueInputSchema` is `.partial()`, so an omitted field stays undefined there and the stored value is kept. */
        revocationCheck: z.boolean().default(true),
        warnDays: z.number().int().min(0).max(90).default(7),
        directory: z.object({ enabled: z.boolean(), code: z.string().trim().toUpperCase().regex(DIRECTORY_CODE, "6 characters, no 0 O 1 I L").optional() }).strict().optional(),
        notes: z.string().trim().max(1000).optional(),
        provider: licenseContactSchema.nullish(),
    })
    .strict();

export type IssueInput = z.infer<typeof issueInputSchema>;

/** Body of a re-issue: any subset of the issue fields (`firm` and `limits` merge field by field) plus `reduce`. */
export const reissueInputSchema = issueInputSchema
    .partial()
    .extend({ firm: firmSchema.partial().optional(), limits: licenseLimitsSchema.partial().optional(), reduce: z.boolean().optional() })
    .strict();

export type ReissueInput = z.infer<typeof reissueInputSchema>;

function invalid(path: string, message: string): ZodError {
    return new ZodError([{ code: "custom", path: [path], message }]);
}

// ---- payload -------------------------------------------------------------------------------------------------------------

export interface PayloadMeta {
    lid: string;
    seq: number;
    supersedes?: number | null;
    /** `YYYY-MM-DD`. */
    issuedAt: string;
    /** Resolved company code (`null` = none). Generated by the caller when `directory.enabled` has no code. */
    directoryCode?: string | null;
}

/**
 * Builds the signed payload from validated input. Throws `ModuleDependencyError` (422) when the module set breaks the registry
 * rules and a `ZodError` (400) when `updatesUntil` is in the past. Key order is fixed, so equal input gives equal bytes.
 */
export function buildLicensePayload(input: IssueInput, meta: PayloadMeta): LicensePayload {
    if (input.updatesUntil < meta.issuedAt) throw invalid("updatesUntil", "Must not be in the past.");
    const modules = MODULE_KEYS.filter((key) => input.modules.includes(key));
    const flags = Object.fromEntries(modules.map((key) => [key, true]));
    const check = validateModuleSet(flags);
    if (!check.ok) throw new ModuleDependencyError(check.missing, check.dependants);
    const firm = Object.fromEntries(Object.entries(input.firm).filter(([, value]) => value != null && value !== ""));
    return {
        v: 1,
        lid: meta.lid,
        seq: meta.seq,
        ...(meta.supersedes ? { supersedes: meta.supersedes } : {}),
        edition: "single-firm",
        issuedAt: meta.issuedAt,
        firm: firm as LicensePayload["firm"],
        domains: input.domains,
        hosting: input.hosting,
        modules,
        limits: Object.fromEntries(LIMIT_KEYS.map((key) => [key, input.limits[key]])) as LicensePayload["limits"],
        whiteLabel: input.whiteLabel,
        ...(input.provider ? { provider: input.provider } : {}),
        updatesUntil: input.updatesUntil,
        revocationCheck: input.revocationCheck,
        warnDays: input.warnDays,
        ...(meta.directoryCode ? { directoryCode: meta.directoryCode } : {}),
    };
}

/** The issue input that would reproduce `payload` (the base for a re-issue). */
export function inputFromPayload(payload: LicensePayload): IssueInput {
    return {
        firm: { ...payload.firm },
        domains: payload.domains,
        hosting: payload.hosting,
        modules: payload.modules as ModuleKey[],
        limits: payload.limits,
        updatesUntil: payload.updatesUntil,
        whiteLabel: payload.whiteLabel,
        revocationCheck: payload.revocationCheck,
        warnDays: payload.warnDays,
        provider: payload.provider ?? null,
        ...(payload.directoryCode ? { directory: { enabled: true, code: payload.directoryCode } } : {}),
    };
}

export type SettingReduction = {
    kind: "setting";
    key: "updatesUntil" | "whiteLabel" | "domain" | "revocationCheck" | "warnDays";
    from: string | number | boolean;
    to: string | number | boolean | null;
};
export type Reduction = { kind: "module"; key: ModuleKey } | { kind: "limit"; key: LimitKey; from: number | null; to: number } | SettingReduction;

/** Settings that make a key worth less or stricter: an earlier `updatesUntil`, white-label off, a removed domain, the revocation check on, a lower `warnDays`. */
function settingReductions(before: LicensePayload, after: LicensePayload): SettingReduction[] {
    const out: SettingReduction[] = [];
    if (after.updatesUntil < before.updatesUntil) out.push({ kind: "setting", key: "updatesUntil", from: before.updatesUntil, to: after.updatesUntil });
    if (before.whiteLabel && !after.whiteLabel) out.push({ kind: "setting", key: "whiteLabel", from: true, to: false });
    for (const domain of before.domains) if (!after.domains.includes(domain)) out.push({ kind: "setting", key: "domain", from: domain, to: null });
    if (!before.revocationCheck && after.revocationCheck) out.push({ kind: "setting", key: "revocationCheck", from: false, to: true });
    if (after.warnDays < before.warnDays) out.push({ kind: "setting", key: "warnDays", from: before.warnDays, to: after.warnDays });
    return out;
}

/** What a re-issue takes away: modules removed, limits lowered (`null` = unlimited counts as the highest) and the settings above. */
export function findReductions(before: LicensePayload, after: LicensePayload): Reduction[] {
    const reductions: Reduction[] = MODULE_KEYS.filter((key) => before.modules.includes(key) && !after.modules.includes(key)).map((key) => ({ kind: "module", key }));
    for (const key of LIMIT_KEYS) {
        const from = before.limits[key];
        const to = after.limits[key];
        if (to !== null && (from === null || to < from)) reductions.push({ kind: "limit", key, from, to });
    }
    return [...reductions, ...settingReductions(before, after)];
}

/** Plain-language summary of what a key unlocks (shown before the Founder confirms). `lid` is null in a preview. */
export function summarizePayload(payload: LicensePayload, lid: string | null = payload.lid) {
    return {
        lid,
        seq: payload.seq,
        firmLegalName: payload.firm.legalName,
        domains: payload.domains,
        hosting: payload.hosting,
        modules: payload.modules.map((key) => ({ key, code: MODULES[key as ModuleKey].prdCode, name: MODULES[key as ModuleKey].name })),
        limits: LIMIT_KEYS.map((key) => ({ resource: key, label: LIMITS[key].label, limit: payload.limits[key] })),
        updatesUntil: payload.updatesUntil,
        whiteLabel: payload.whiteLabel,
        revocationCheck: payload.revocationCheck,
        warnDays: payload.warnDays,
        directoryCode: payload.directoryCode ?? null,
    };
}

// ---- signing -------------------------------------------------------------------------------------------------------------

export interface SignedLicense {
    licenseJws: string;
    instanceCertJws: string;
    licenseText: string;
}

/** Signs the license and its instance certificate, then verifies the result with the same code installs use. */
export function signLicense(payload: LicensePayload, key: SigningKey): SignedLicense {
    const licenseJws = signCompactJws({ typ: JWS_TYP.license, kid: key.kid, payload, privateKeyPem: key.privateKeyPem });
    const instanceCertJws = signCompactJws({
        typ: JWS_TYP.instance,
        kid: key.kid,
        payload: {
            v: 1,
            lid: payload.lid,
            seq: payload.seq,
            edition: payload.edition,
            domains: payload.domains,
            firmName: payload.firm.legalName,
            whiteLabel: payload.whiteLabel,
            issuedAt: payload.issuedAt,
        },
        privateKeyPem: key.privateKeyPem,
    });
    const licenseText = formatLicenseFile({ licenseJws, instanceCertJws });
    const check = verifyLicenseText(licenseText);
    if (!check.ok) throw new Error(`Issued license failed its own verification (${check.reason}).`);
    return { licenseJws, instanceCertJws, licenseText };
}

/** Offline path (CLI): validate input, build the payload for the given lid/seq and sign. Same builder as the service. */
export function signLicenseFromInput(rawInput: unknown, meta: PayloadMeta, key: SigningKey): { payload: LicensePayload } & SignedLicense {
    const payload = buildLicensePayload(issueInputSchema.parse(rawInput), meta);
    return { payload, ...signLicense(payload, key) };
}

/** A 48-hour owner-recovery token (P2.10.7). `domain` must be one of the license's domains (checked by the caller). */
export function signRecoveryToken(args: { lid: string; domain: string; now: Date }, key: SigningKey): { token: string; payload: RecoveryPayload; expiresAt: Date } {
    const iat = Math.floor(args.now.getTime() / 1000);
    const payload: RecoveryPayload = { lid: args.lid, domain: args.domain, purpose: "owner-recovery", iat, exp: iat + RECOVERY_TTL_SECONDS, nonce: randomBytes(18).toString("base64url") };
    const token = signCompactJws({ typ: JWS_TYP.recovery, kid: key.kid, payload, privateKeyPem: key.privateKeyPem });
    return { token, payload, expiresAt: new Date(payload.exp * 1000) };
}

/** A signed revocation-status answer (P2.10.8). */
export function signRevocationStatus(payload: RevocationPayload, key: SigningKey): string {
    return signCompactJws({ typ: JWS_TYP.revocation, kid: key.kid, payload, privateKeyPem: key.privateKeyPem });
}
