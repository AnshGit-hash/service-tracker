// lib/license/install.ts
// Installing a license key, the license page data and owner-recovery redemption on a single-firm install
// (docs/ARCHITECTURE.md P2.10.3, P2.10.5, P2.10.7; API.md L4).
//
// installState (collection `installState`, one document `_id: "install"`, single-firm only). Written by this file unless noted:
//   setupCodeHash, setupCodeExpiresAt, setupCompletedAt   the setup wizard (T-175)
//   lid: string                  license id of the installed key; a pasted key must have the same lid (WRONG_FIRM)
//   licenseJws: string           the license token (or a whole two-block file text), re-verified on every load
//   instanceCertJws: string      the instance-certificate token
//   highestSeq: number           highest `seq` ever installed; a lower one is refused (OLDER_THAN_INSTALLED)
//   lastSeenAt: Date             only moves forward ($max); clock-rollback detection
//   problem: { code: "WRONG_DOMAIN" | "REVOKED", since: Date } | null   start of the warning window, kept by the monitor
//   revocation: { lid, seq, status, checkedAt } | null                   last accepted revocation answer
//   usedRecoveryNonces: string[] nonces of redeemed recovery tokens (single use)
//   recoveryNotice: { at, lid, channels } | null   the last recovery redemption (owner banner)
//   installedAt, updatedAt: Date; schemaVersion: 1
// The stored text is never trusted because it is stored: every load verifies it again (lib/license/state.ts).
// Editing highestSeq or problem.since in the database can only help the editor's own warning window or rollback; it unlocks
// no module or limit, because those come only from a verified signature.

import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { invalidateAll } from "@/lib/entitlements/cache";
import { EntitlementError } from "@/lib/entitlements/errors";
import { getUsage } from "@/lib/entitlements/limits";
import { connectToDatabase } from "@/lib/mongodb";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { HttpError } from "@/lib/security/validation";
import { inTransaction, recordAudit, type AuditContext } from "@/lib/services/entitlementAudit.service";
import { passwordPolicyError } from "@/lib/services/owner.service";
import { versionInfo } from "@/lib/version";
import { appVersion } from "./revocation";
import { installState, INSTALL_ID, defaultLicenseSource } from "./source";
import { licenseState, problemPhase, refreshLicenseState, updatesActive } from "./state";
import { notifyOwnerOfRecovery, type OldOwnerContact } from "./recovery-notice";
import { verifyRecoveryToken, type RecoveryFailureReason } from "./tokens";
import { verifyLicenseText, type LicenseFailureReason } from "./verify";

const LICENSE_INVALID_MESSAGES: Record<LicenseFailureReason, string> = {
    MALFORMED: "This is not a SmartCare license key.",
    BAD_SIGNATURE: "This license key has been changed or damaged.",
    UNKNOWN_KEY: "This license key was not issued for this version of SmartCare.",
    WRONG_EDITION: "This license key is for a different edition of SmartCare.",
    WRONG_FIRM: "This license key belongs to a different company.",
    OLDER_THAN_INSTALLED: "This key is older than the one already installed.",
    WRONG_DOMAIN: "This license key is not valid for the address this server uses.",
};

export function licenseInvalid(reason: LicenseFailureReason, extra: Record<string, unknown> = {}): EntitlementError {
    return new EntitlementError(400, "LICENSE_INVALID", LICENSE_INVALID_MESSAGES[reason], { reason, ...extra });
}

/**
 * Verifies and installs a pasted (or first-installed) key, and applies it at once, with no restart (US-016).
 * Refused with `LICENSE_INVALID { reason }` when it is malformed, tampered, untrusted, for another edition, another firm
 * (`lid` differs from the installed one), older than the installed `seq`, or for another domain than `APP_PUBLIC_URL`.
 */
export async function installLicense(text: string, ctx: AuditContext, now: Date = new Date()): Promise<void> {
    if (process.env.SMARTCARE_LICENSE_FILE?.trim()) {
        throw new HttpError("This server reads its license from a file. Replace the file instead.", 409, { code: "LICENSE_FILE_MANAGED" });
    }
    const collection = await installState();
    const current = await collection.findOne({ _id: INSTALL_ID });
    const result = verifyLicenseText(text, {
        installedLid: typeof current?.lid === "string" ? current.lid : null,
        installedHighestSeq: typeof current?.highestSeq === "number" ? current.highestSeq : null,
        appPublicUrl: process.env.APP_PUBLIC_URL,
    });
    if (!result.ok) {
        throw licenseInvalid(result.reason, result.reason === "WRONG_DOMAIN" ? { licensedDomains: result.verified?.payload.domains } : {});
    }
    const { license } = result;
    try {
        await inTransaction(async (session) => {
            // Only the writer that still sees a highestSeq not above this key wins (two pastes at once).
            await (await installState()).updateOne(
                { _id: INSTALL_ID, highestSeq: { $not: { $gt: license.payload.seq } } } as never,
                {
                    $set: { lid: license.payload.lid, licenseJws: license.tokens.licenseJws, instanceCertJws: license.tokens.instanceCertJws, problem: null, updatedAt: now },
                    $max: { highestSeq: license.payload.seq },
                    $setOnInsert: { installedAt: now, usedRecoveryNonces: [], schemaVersion: 1 },
                },
                { upsert: true, session },
            );
            await recordAudit(
                ctx,
                [
                    {
                        licenseId: license.payload.lid,
                        action: "license.install",
                        item: `license:${license.payload.lid}`,
                        before: current?.lid ? { lid: current.lid, seq: current.highestSeq ?? null } : null,
                        after: { lid: license.payload.lid, seq: license.payload.seq, modules: license.modules, limits: license.limits, domains: license.payload.domains },
                    },
                ],
                session,
            );
        });
    } catch (error) {
        if ((error as { code?: number }).code === 11000) throw licenseInvalid("OLDER_THAN_INSTALLED");
        throw error;
    }
    invalidateAll();
    await refreshLicenseState(defaultLicenseSource(), now);
}

// ---- license page (GET /api/license) -------------------------------------------------------------------------------------

/** API.md L4 `GET /api/license`, plus the fields listed under "Added" in the T-173 report. */
export async function getLicenseView(firmId: string, now: Date = new Date()) {
    const state = licenseState();
    const build = versionInfo(); // spelled out below (not spread) so the two returns stay one union type
    const { db } = await connectToDatabase();
    const tamperEvents = await db.collection("entitlementAudit").countDocuments({ action: "tamper.detected" });
    // After a recovery token reset the owner's credentials: a banner the owner sees at the next sign-in.
    const notice = ((await db.collection("installState").findOne({ _id: INSTALL_ID as never }, { projection: { recoveryNotice: 1 } })) as { recoveryNotice?: { at?: Date; lid?: string } } | null)?.recoveryNotice;
    // Shown for 14 days after the redemption, then it expires (the server never needs a dismiss).
    const recoveryNotice = notice?.at instanceof Date && now.getTime() - notice.at.getTime() < RECOVERY_NOTICE_DAYS * 86_400_000 ? { at: notice.at.toISOString(), lid: String(notice.lid ?? "") } : null;
    if (state.kind !== "active") {
        const reason = state.kind === "unlicensed" ? state.reason : "MISSING";
        return {
            status: "unlicensed" as const,
            lid: null, seq: null, kid: null, issuedAt: null, firmLegalName: null, domains: [], modules: {}, limits: [],
            updatesUntil: null, updatesActive: false, whiteLabel: false, appVersion: appVersion(), version: build.version, featureLine: build.featureLine, featureLineDate: build.featureLineDate, provider: null,
            problem: { code: reason, since: null, phase: "locked" as const, lockoutOn: null },
            warnDays: null,
            hostProblemSince: null,
            recoveryNotice,
            tamperEvents,
        };
    }
    const { payload } = state.license;
    const phase = problemPhase(state.problem, state.problemSince, payload.warnDays, now);
    const usage = await getUsage(firmId, now);
    return {
        status: "active" as const,
        lid: payload.lid,
        seq: payload.seq,
        kid: state.license.kid,
        issuedAt: payload.issuedAt,
        firmLegalName: payload.firm.legalName,
        domains: payload.domains,
        modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, state.license.modules.includes(key)])),
        limits: usage.map(({ resource, limit, used, percent }) => ({ resource, limit, used, percent })),
        updatesUntil: payload.updatesUntil,
        updatesActive: updatesActive(state.license, now),
        whiteLabel: payload.whiteLabel,
        appVersion: appVersion(),
        version: build.version,
        featureLine: build.featureLine,
        featureLineDate: build.featureLineDate,
        provider: payload.provider ?? null,
        hosting: payload.hosting,
        warnDays: payload.warnDays,
        revocationCheck: payload.revocationCheck,
        clock: state.clock.suspect ? { suspect: true, reason: state.clock.reason } : null,
        problem: state.problem
            ? { code: state.problem.code, since: state.problemSince!.toISOString(), phase: phase.phase === "ok" ? ("warning" as const) : phase.phase, lockoutOn: phase.phase === "ok" ? null : phase.lockoutOn.toISOString().slice(0, 10) }
            : null,
        /** A request came from a host the license does not name (repeatedly, from an owner or firm admin session): the owner is warned. */
        hostProblemSince: state.hostProblemSince?.toISOString() ?? null,
        recoveryNotice,
        tamperEvents,
    };
}

// ---- recovery redemption (POST /api/license/recover) ---------------------------------------------------------------------

const RECOVERY_NOTICE_DAYS = 14;

export class RecoveryInvalidError extends Error {
    constructor(readonly reason: RecoveryFailureReason) {
        super("This recovery token cannot be used.");
        this.name = "RecoveryInvalidError";
    }
}

/** The host the request was made to: the header named by `TRUSTED_HOST_HEADER` behind a proxy, else `Host` (P2.10.4). */
export function requestHostOf(headers: { get(name: string): string | null }): string | null {
    const named = process.env.TRUSTED_HOST_HEADER?.trim().toLowerCase();
    const raw = (named ? headers.get(named) : null) ?? headers.get("host");
    return raw ? raw.split(",")[0].trim() : null;
}

export interface RecoveryRequest {
    token: string;
    newPassword: string;
    newEmail?: string;
    newPhone?: string;
    requestHost: string | null;
}

/**
 * Redeems a 48-hour recovery token: resets the owner's password (and email or phone if given), marks the nonce used and audits
 * `recovery.redeem`. The token cannot read data and works once. Input errors are `HttpError` 400 and do not consume the token.
 */
export async function redeemRecovery(request: RecoveryRequest, ctx: AuditContext, now: Date = new Date()): Promise<void> {
    const policy = passwordPolicyError(request.newPassword);
    if (policy) throw new HttpError(policy, 400, { code: "VALIDATION", fields: { newPassword: policy } });
    if (request.newEmail !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.newEmail)) throw new HttpError("Enter a valid email address.", 400, { code: "VALIDATION", fields: { newEmail: "Enter a valid email address." } });
    if (request.newPhone !== undefined && !/^\+?[0-9 ()-]{7,20}$/.test(request.newPhone)) throw new HttpError("Enter a valid phone number.", 400, { code: "VALIDATION", fields: { newPhone: "Enter a valid phone number." } });

    const state = licenseState();
    if (state.kind !== "active") throw new RecoveryInvalidError("WRONG_LICENSE");
    const collection = await installState();
    const install = await collection.findOne({ _id: INSTALL_ID });
    const used = Array.isArray((install as { usedRecoveryNonces?: unknown } | null)?.usedRecoveryNonces) ? ((install as unknown as { usedRecoveryNonces: string[] }).usedRecoveryNonces) : [];
    const checked = verifyRecoveryToken(request.token, {
        installedLid: state.license.payload.lid,
        licensedDomains: state.license.payload.domains,
        requestHost: request.requestHost,
        now,
        usedNonces: used,
    });
    if (!checked.ok) throw new RecoveryInvalidError(checked.reason);
    const { nonce } = checked.payload;
    const passwordHash = await bcrypt.hash(request.newPassword, 10);
    const newEmail = request.newEmail?.trim().toLowerCase();
    // Input errors do not consume the token: an e-mail that another account already uses is refused first (review L2).
    if (newEmail) {
        const { db } = await connectToDatabase();
        const taken = await db.collection("users").findOne({ email: newEmail, role: { $ne: "owner" } }, { projection: { _id: 1 } });
        if (taken) throw new HttpError("This email is already used by another account.", 409, { code: "EMAIL_IN_USE" });
    }
    let oldContact: OldOwnerContact = {};
    let ownerId: ObjectId | null = null;

    await inTransaction(async (session) => {
        // Single use: the nonce is claimed atomically, so two redemptions at once cannot both succeed.
        const claimed = await collection.updateOne({ _id: INSTALL_ID, usedRecoveryNonces: { $ne: nonce } } as never, { $push: { usedRecoveryNonces: nonce }, $set: { updatedAt: now } } as never, { session });
        if (claimed.matchedCount !== 1) throw new RecoveryInvalidError("USED");
        const { db } = await connectToDatabase();
        const users = db.collection("users");
        const owner = await users.findOne({ role: "owner" }, { session });
        if (!owner) throw new HttpError("No owner account exists on this install.", 409, { code: "OWNER_MISSING" });
        ownerId = owner._id as ObjectId;
        oldContact = { name: typeof owner.name === "string" ? owner.name : null, email: typeof owner.email === "string" ? owner.email : null, phone: typeof owner.phone === "string" ? owner.phone : null };
        // `passwordChangedAt` ends every session the owner already has (checked by withAuth).
        const set: Record<string, unknown> = { password: passwordHash, mustChangePassword: false, updatedAt: now, passwordChangedAt: now };
        if (newEmail) set.email = newEmail;
        if (request.newPhone) set.phone = request.newPhone.trim();
        await users.updateOne({ _id: owner._id as ObjectId }, { $set: set }, { session });
        await recordAudit(
            ctx,
            [{ licenseId: checked.payload.lid, action: "recovery.redeem", item: `user:${String(owner._id)}`, before: null, after: { nonce, emailChanged: !!newEmail, phoneChanged: !!request.newPhone, ownerNotified: "see recovery.notify" } }],
            session,
        );
    });

    // Tell the OLD owner contact, and leave a banner for the owner's next sign-in. Neither can undo or block the recovery.
    const results = await notifyOwnerOfRecovery(oldContact, checked.payload.lid, now);
    const channels = results.filter((r) => r.outcome === "accepted").map((r) => r.channel);
    await collection.updateOne({ _id: INSTALL_ID }, { $set: { recoveryNotice: { at: now, lid: checked.payload.lid, channels } } }).catch(() => undefined);
    // "accepted" = the provider took it; delivery is not known. Recorded per channel in its own audit entry.
    await recordAudit(ctx, [{ licenseId: checked.payload.lid, action: "recovery.notify", item: `user:${String(ownerId)}`, before: null, after: { channels: results } }]).catch(() => undefined);
    console.warn(`[license] recovery.redeem lid=${checked.payload.lid} notice accepted by: ${channels.join(",") || "none"}`);
}

