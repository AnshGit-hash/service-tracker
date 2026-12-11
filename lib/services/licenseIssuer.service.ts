// lib/services/licenseIssuer.service.ts
// License issuer and register (SaaS master admin; docs/ARCHITECTURE.md P2.10.6-P2.10.8, API.md L3, US-012/US-016).
// Every action is written with its audit entry in one transaction. The signing key is read only by `loadSigningKey()`.

import bcrypt from "bcrypt";
import { ObjectId, type ClientSession, type Collection } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { formatLicenseFile } from "@/lib/license/format";
import {
    buildLicensePayload,
    findReductions,
    generateDirectoryCode,
    inputFromPayload,
    issueInputSchema,
    loadSigningKey,
    reissueInputSchema,
    signLicense,
    signRecoveryToken,
    signRevocationStatus,
    SigningKeyMissingError,
    summarizePayload,
    type IssueInput,
    type SigningKey,
} from "@/lib/license/issuer";
import type { LicensePayload } from "@/lib/license/verify";
import { deactivateDirectory, syncDirectory } from "@/lib/services/directory.service";
import { inTransaction, recordAudit, type AuditContext } from "@/lib/services/entitlementAudit.service";
import { PlanError } from "@/lib/services/planHttp";
import { clearRateLimit, enforceRateLimits as enforceCounted, type RateLimitRule } from "@/lib/security/rate-limit";
import { HttpError } from "@/lib/security/validation";

type VersionState = "current" | "superseded";

export interface LicenseVersion {
    seq: number;
    payload: LicensePayload;
    licenseJws: string;
    instanceCertJws: string;
    issuedAt: string;
    issuedBy: { id: string; name: string };
    note: string | null;
    state: VersionState;
}

export interface LicenseDocument {
    _id: string;
    firm: LicensePayload["firm"];
    domains: string[];
    hosting: "self" | "founder";
    directoryCode: string | null;
    status: "active" | "revoked";
    currentSeq: number;
    versions: LicenseVersion[];
    createdAt: Date;
    revokedAt?: Date;
}

const COLLECTION = "licenses";
const COUNTERS = "licenseCounters";
let indexReady = false;

async function licenses(): Promise<Collection<LicenseDocument>> {
    const { db } = await connectToDatabase();
    const collection = db.collection<LicenseDocument>(COLLECTION);
    if (!indexReady) {
        await collection.createIndex({ directoryCode: 1 }, { unique: true, partialFilterExpression: { directoryCode: { $type: "string" } } });
        indexReady = true;
    }
    return collection;
}

export function signingKeyOrRefuse(): SigningKey {
    try {
        return loadSigningKey();
    } catch (err) {
        if (err instanceof SigningKeyMissingError) throw new PlanError(503, err.message, { code: "SIGNING_KEY_MISSING" });
        throw err;
    }
}

const today = (): string => new Date().toISOString().slice(0, 10);
const actorOf = (ctx: AuditContext): { id: string; name: string } => ("system" in ctx.actor ? { id: "system", name: `system:${ctx.actor.system}` } : { id: ctx.actor.id ?? "system", name: ctx.actor.name });

function isDuplicate(err: unknown): boolean {
    return (err as { code?: number } | null)?.code === 11000;
}

async function nextLid(session: ClientSession): Promise<string> {
    const year = new Date().getUTCFullYear();
    const { db } = await connectToDatabase();
    const counter = await db.collection<{ _id: string; n: number }>(COUNTERS).findOneAndUpdate({ _id: `lid-${year}` }, { $inc: { n: 1 } }, { upsert: true, returnDocument: "after", session });
    return `LIC-${year}-${String(counter!.n).padStart(4, "0")}`;
}

function notFound(): PlanError {
    return new PlanError(404, "License not found.");
}

async function loadOrThrow(lid: string): Promise<LicenseDocument> {
    const doc = await (await licenses()).findOne({ _id: lid });
    if (!doc) throw notFound();
    return doc;
}

const currentVersion = (doc: LicenseDocument): LicenseVersion => doc.versions.find((v) => v.seq === doc.currentSeq)!;

/** Issues version 1. `preview` returns the summary only: nothing is signed or stored, and no key is needed. */
export async function issueLicense(rawBody: unknown, ctx: AuditContext, options: { preview?: boolean } = {}) {
    const { password, rest } = splitPassword(rawBody);
    const input = issueInputSchema.parse(rest);
    const requestedCode = input.directory?.enabled ? input.directory.code : undefined;

    if (options.preview) {
        const payload = buildLicensePayload(input, { lid: "LIC-0000-0000", seq: 1, issuedAt: today(), directoryCode: input.directory?.enabled ? (requestedCode ?? null) : null });
        return { preview: true as const, summary: summarizePayload(payload, null) };
    }

    const key = signingKeyOrRefuse();
    await confirmIssuer(ctx, password);
    for (let attempt = 0; attempt < 5; attempt++) {
        const directoryCode = input.directory?.enabled ? (requestedCode ?? generateDirectoryCode()) : null;
        try {
            return await inTransaction(async (session) => {
                const lid = await nextLid(session);
                const payload = buildLicensePayload(input, { lid, seq: 1, issuedAt: today(), directoryCode });
                const signed = signLicense(payload, key);
                const version: LicenseVersion = {
                    seq: 1,
                    payload,
                    licenseJws: signed.licenseJws,
                    instanceCertJws: signed.instanceCertJws,
                    issuedAt: payload.issuedAt,
                    issuedBy: actorOf(ctx),
                    note: input.notes ?? null,
                    state: "current",
                };
                await (await licenses()).insertOne(
                    { _id: lid, firm: payload.firm, domains: payload.domains, hosting: payload.hosting, directoryCode, status: "active", currentSeq: 1, versions: [version], createdAt: new Date() },
                    { session },
                );
                await syncDirectory({ lid, previousCode: null, code: directoryCode, domains: payload.domains, firmName: payload.firm.legalName, active: true }, session);
                await recordAudit(ctx, [{ licenseId: lid, action: "license.issue", item: `license:${lid}`, before: null, after: { ...auditShape(payload), passwordConfirmed: true }, note: input.notes ?? null }], session);
                return { lid, seq: 1, licenseText: signed.licenseText, summary: summarizePayload(payload) };
            });
        } catch (err) {
            if (!isDuplicate(err)) throw err;
            if (requestedCode) throw new PlanError(409, "That directory code is already taken.", { code: "DIRECTORY_CODE_TAKEN" });
            // an auto-generated code collided: draw another
        }
    }
    throw new PlanError(503, "Could not allocate a directory code. Try again.");
}

/** What the audit trail keeps of a version: enough to see what changed, never the signed tokens. */
function auditShape(payload: LicensePayload) {
    return { seq: payload.seq, modules: payload.modules, limits: payload.limits, domains: payload.domains, updatesUntil: payload.updatesUntil, whiteLabel: payload.whiteLabel, revocationCheck: payload.revocationCheck };
}

/** Issues version `seq + 1`. Taking modules or limits away needs `reduce: true` (US-016). The old version becomes superseded. */
export async function reissueLicense(lid: string, rawBody: unknown, ctx: AuditContext) {
    try {
        return await reissue(lid, rawBody, ctx);
    } catch (err) {
        if (isDuplicate(err)) throw new PlanError(409, "That directory code is already taken.", { code: "DIRECTORY_CODE_TAKEN" });
        throw err;
    }
}

async function reissue(lid: string, rawBody: unknown, ctx: AuditContext) {
    const { password, rest } = splitPassword(rawBody);
    const body = reissueInputSchema.parse(rest);
    const key = signingKeyOrRefuse();
    await confirmIssuer(ctx, password);
    return inTransaction(async (session) => {
        const collection = await licenses();
        const doc = await collection.findOne({ _id: lid }, { session });
        if (!doc) throw notFound();
        if (doc.status === "revoked") throw new PlanError(409, "This license is revoked and cannot be re-issued.", { code: "LICENSE_REVOKED" });
        const previous = currentVersion(doc).payload;

        const { reduce, firm, limits, ...rest } = body;
        const base = inputFromPayload(previous);
        const merged: IssueInput = issueInputSchema.parse({
            ...base,
            ...rest,
            firm: { ...base.firm, ...firm },
            limits: { ...base.limits, ...limits },
            directory: rest.directory ?? base.directory,
        });
        const directoryCode = merged.directory?.enabled ? (merged.directory.code ?? previous.directoryCode ?? generateDirectoryCode()) : null;
        const seq = doc.currentSeq + 1;
        const payload = buildLicensePayload(merged, { lid, seq, supersedes: doc.currentSeq, issuedAt: today(), directoryCode });

        const reduced = findReductions(previous, payload);
        if (reduced.length > 0 && reduce !== true) {
            throw new PlanError(409, "This change takes features away. Confirm the reduction to continue.", { code: "REDUCTION_NOT_CONFIRMED", reduced });
        }

        const signed = signLicense(payload, key);
        const version: LicenseVersion = {
            seq,
            payload,
            licenseJws: signed.licenseJws,
            instanceCertJws: signed.instanceCertJws,
            issuedAt: payload.issuedAt,
            issuedBy: actorOf(ctx),
            note: merged.notes ?? null,
            state: "current",
        };
        // Optimistic: only the writer that saw `currentSeq` wins.
        const marked = await collection.updateOne(
            { _id: lid, currentSeq: doc.currentSeq },
            { $set: { "versions.$[].state": "superseded", currentSeq: seq, firm: payload.firm, domains: payload.domains, hosting: payload.hosting, directoryCode } },
            { session },
        );
        if (marked.matchedCount !== 1) throw new PlanError(409, "The license changed while you were editing it. Reload and try again.", { code: "VERSION_CONFLICT" });
        await collection.updateOne({ _id: lid }, { $push: { versions: version } }, { session });
        await syncDirectory({ lid, previousCode: doc.directoryCode, code: directoryCode, domains: payload.domains, firmName: payload.firm.legalName, active: true }, session);
        await recordAudit(
            ctx,
            [{ licenseId: lid, action: "license.reissue", item: `license:${lid}`, before: auditShape(previous), after: { ...auditShape(payload), passwordConfirmed: true }, note: merged.notes ?? null, internalNote: reduced.length ? `reduction confirmed: ${JSON.stringify(reduced)}` : null }],
            session,
        );
        return { lid, seq, licenseText: signed.licenseText, summary: summarizePayload(payload), ...(reduced.length ? { reduced } : {}) };
    });
}

export async function listLicenses() {
    const docs = await (await licenses()).find({}).sort({ createdAt: -1 }).toArray();
    return {
        items: docs.map((doc) => {
            const current = currentVersion(doc);
            return {
                lid: doc._id,
                firmLegalName: doc.firm.legalName,
                domains: doc.domains,
                hosting: doc.hosting,
                status: doc.status,
                currentSeq: doc.currentSeq,
                issuedAt: current.issuedAt,
                updatesUntil: current.payload.updatesUntil,
                directoryCode: doc.directoryCode,
            };
        }),
    };
}

/** Register entry with its version history. The signed tokens are not returned here: use the download. */
export async function getLicense(lid: string) {
    const doc = await loadOrThrow(lid);
    return {
        lid: doc._id,
        firm: doc.firm,
        domains: doc.domains,
        hosting: doc.hosting,
        status: doc.status,
        directoryCode: doc.directoryCode,
        versions: doc.versions.map((v) => ({ seq: v.seq, issuedAt: v.issuedAt, issuedBy: v.issuedBy, state: v.state, payload: v.payload, note: v.note })),
    };
}

/** The two-block license file of one version (default: the current one). */
export async function downloadLicense(lid: string, seq?: number): Promise<{ filename: string; text: string }> {
    const doc = await loadOrThrow(lid);
    const version = doc.versions.find((v) => v.seq === (seq ?? doc.currentSeq));
    if (!version) throw notFound();
    return { filename: `smartcare-license-${lid}-v${version.seq}.txt`, text: formatLicenseFile({ licenseJws: version.licenseJws, instanceCertJws: version.instanceCertJws }) };
}

/** Marks the license revoked. Only copies with `revocationCheck` notice it. Revoking twice is a no-op. */
export async function revokeLicense(lid: string, rawBody: unknown, ctx: AuditContext) {
    const note = parseNote(rawBody);
    return inTransaction(async (session) => {
        const collection = await licenses();
        const doc = await collection.findOne({ _id: lid }, { session });
        if (!doc) throw notFound();
        if (doc.status === "revoked") return { status: "revoked" as const };
        await collection.updateOne({ _id: lid }, { $set: { status: "revoked", revokedAt: new Date() } }, { session });
        await deactivateDirectory(lid, session);
        await recordAudit(ctx, [{ licenseId: lid, action: "license.revoke", item: `license:${lid}`, before: { status: "active" }, after: { status: "revoked" }, note }], session);
        return { status: "revoked" as const };
    });
}

function parseNote(rawBody: unknown): string | null {
    const note = rawBody && typeof rawBody === "object" ? (rawBody as { note?: unknown }).note : undefined;
    if (note === undefined || note === null) return null;
    if (typeof note !== "string" || note.length > 500) throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { note: "Must be text of at most 500 characters." } });
    return note.trim() || null;
}

/** Rate limits as a `PlanError` 429, so the route answers 429 and not 500. */
async function enforceRateLimits(rules: RateLimitRule[], message: string): Promise<void> {
    try {
        await enforceCounted(rules, message);
    } catch (error) {
        if (error instanceof HttpError && error.status === 429) throw new PlanError(429, error.message, { code: "RATE_LIMITED", ...error.extra });
        throw error;
    }
}

const DAY_SECONDS = 24 * 60 * 60;
const RECOVERY_PER_LICENSE_PER_DAY = 3;
const RECOVERY_PER_ADMIN_PER_DAY = 10;

/**
 * Step-up for issuing a recovery token (review H1): the master admin must re-enter their own password, checked here against the
 * database. Wrong passwords are limited too. The password is never logged or audited.
 */
async function verifyActorPassword(ctx: AuditContext, password: unknown): Promise<string> {
    const actorId = "id" in ctx.actor ? ctx.actor.id : null;
    if (!actorId || !ObjectId.isValid(actorId)) throw new PlanError(403, "Password confirmation failed.", { code: "PASSWORD_INCORRECT" });
    await enforceRateLimits([{ scope: "recovery-token:password-fail", subject: actorId, limit: 5, windowSeconds: 3600 }], "Too many wrong passwords. Please try again later.");
    const { db } = await connectToDatabase();
    const user = await db.collection("users").findOne({ _id: new ObjectId(actorId), role: "masterAdmin" }, { projection: { password: 1 } });
    const hash = typeof user?.password === "string" ? user.password : null;
    if (typeof password !== "string" || !password || !hash || !(await bcrypt.compare(password, hash))) {
        throw new PlanError(403, "Password confirmation failed.", { code: "PASSWORD_INCORRECT" });
    }
    await clearRateLimit("recovery-token:password-fail", actorId);
    return actorId;
}

const ISSUE_PER_ADMIN_PER_DAY = 20;

/** Splits `password` (the master admin confirming themselves) from the license fields, which are validated without it. */
function splitPassword(rawBody: unknown): { password: unknown; rest: unknown } {
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) return { password: undefined, rest: rawBody };
    const { password, ...rest } = rawBody as Record<string, unknown>;
    return { password, rest };
}

/**
 * Issuing or re-issuing a license needs the master admin's own password again (review H1), checked like the recovery token's, with
 * the same wrong-password limit and a daily cap per admin. Nothing is signed or stored before this passes.
 */
async function confirmIssuer(ctx: AuditContext, password: unknown): Promise<void> {
    const actorId = await verifyActorPassword(ctx, password);
    await enforceRateLimits([{ scope: "license-issue:admin", subject: actorId, limit: ISSUE_PER_ADMIN_PER_DAY, windowSeconds: DAY_SECONDS }], "Too many licenses were issued today. Please try again tomorrow.");
}

/**
 * A 48-hour, single-use owner-recovery token for the current version's domain (or the one named). Needs the master admin's
 * password again and is limited to 3 per license and 10 per master admin per day. Audited without the token or the password.
 */
export async function issueRecoveryToken(lid: string, rawBody: unknown, ctx: AuditContext) {
    const body = rawBody && typeof rawBody === "object" ? (rawBody as { verifiedHow?: unknown; domain?: unknown; password?: unknown }) : {};
    const verifiedHow = typeof body.verifiedHow === "string" ? body.verifiedHow.trim() : "";
    if (verifiedHow.length < 3 || verifiedHow.length > 500) {
        throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { verifiedHow: "Say how the owner was verified (3-500 characters)." } });
    }
    const key = signingKeyOrRefuse();
    const doc = await loadOrThrow(lid);
    if (doc.status === "revoked") throw new PlanError(409, "This license is revoked.", { code: "LICENSE_REVOKED" });
    const actorId = await verifyActorPassword(ctx, body.password);
    await enforceRateLimits(
        [
            { scope: "recovery-token:license", subject: lid, limit: RECOVERY_PER_LICENSE_PER_DAY, windowSeconds: DAY_SECONDS },
            { scope: "recovery-token:admin", subject: actorId, limit: RECOVERY_PER_ADMIN_PER_DAY, windowSeconds: DAY_SECONDS },
        ],
        "Recovery tokens are limited. Please try again tomorrow.",
    );
    const domains = currentVersion(doc).payload.domains;
    const domain = typeof body.domain === "string" ? body.domain.trim().toLowerCase() : domains[0];
    if (!domains.includes(domain)) throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { domain: "Must be one of the license's domains." } });

    const issued = signRecoveryToken({ lid, domain, now: new Date() }, key);
    await inTransaction(async (session) => {
        await recordAudit(
            ctx,
            [{ licenseId: lid, action: "recovery.issue", item: `license:${lid}`, before: null, after: { domain, nonce: issued.payload.nonce, expiresAt: issued.expiresAt.toISOString(), passwordConfirmed: true }, internalNote: `verified: ${verifiedHow}` }],
            session,
        );
    });
    return { token: issued.token, expiresAt: issued.expiresAt.toISOString() };
}

/** Signed answer for `GET /api/licenses/status`. Unknown lid or seq answers `unknown`. Reveals no business data. */
export async function licenseStatusToken(lid: string, seq: number): Promise<string> {
    const key = signingKeyOrRefuse();
    const doc = await (await licenses()).findOne({ _id: lid }, { projection: { status: 1, currentSeq: 1, versions: { $elemMatch: { seq } } } });
    const known = !!doc && (doc.versions?.length ?? 0) > 0;
    const status = !known ? "unknown" : doc.status === "revoked" ? "revoked" : seq < doc.currentSeq ? "superseded" : "active";
    return signRevocationStatus({ lid, seq, status, checkedAt: new Date().toISOString() }, key);
}
