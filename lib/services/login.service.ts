import { connectToDatabase } from "@/lib/mongodb";
import { SignJWT } from "jose";
import bcrypt from "bcrypt";
import { getJwtSecretKey } from "@/lib/auth";
import { ObjectId } from "mongodb";
import { HttpError } from "@/lib/security/validation";
import { withinRateLimits } from "@/lib/security/rate-limit";
import { clientEntitlements, type ClientEntitlements } from "@/lib/entitlements/client-view";
import { logEntitlementError } from "@/lib/entitlements/fail-open";
import { AccessBlockedError, type EntitlementError } from "@/lib/entitlements/errors";
import { evaluateGuard, modeFor } from "@/lib/entitlements/guard";
import { getProviderContact } from "@/lib/entitlements/provider";
import { getEntitlements } from "@/lib/entitlements/resolver";
import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { FIRM_BOUND_ROLES, type Role } from "@/lib/modules/registry";
import { edition } from "@/lib/edition";

// A simple regex to check if the identifier is an email.
const isEmail = (identifier: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);

type LoginPayloadOptions = {
    /** Request carried `X-SC-Client: mobile/*`. */
    mobileClient?: boolean;
    masterOverride?: boolean;
    impersonatedBy?: {
        id: string;
        name: string;
        email?: string | null;
        phone?: string | null;
    } | null;
};

// The master-password fallback is tried after EVERY wrong password, so one guess against any account is also a guess at
// the master password. Besides the per-IP / per-identifier login limits, the fallback itself is capped across all
// accounts; past the cap it is simply skipped (a wrong password stays "Invalid credentials") until the window passes.
const MASTER_FALLBACK_GLOBAL_LIMIT = { limit: 30, windowSeconds: 900 };

/**
 * The account whose password is the "master password". SaaS: any active master admin (unchanged). Single-firm (DECISIONS
 * 2026-12-10): only the active owner; there is no Founder account on a lifetime install.
 */
async function findMasterAdminByPassword(db: any, password: string) {
    const allowed = await withinRateLimits([{ scope: 'master-fallback:global', subject: 'all', ...MASTER_FALLBACK_GLOBAL_LIMIT }]);
    if (!allowed) return null;
    const masterRole = edition() === 'single-firm' ? 'owner' : 'masterAdmin';
    const masterAdmins = await db.collection('users')
        .find({ role: masterRole, status: 'active', password: { $exists: true } })
        .project({ password: 1, name: 1, email: 1, phone: 1, firmId: 1 })
        .toArray();

    for (const masterAdmin of masterAdmins) {
        const isMasterPasswordValid = await bcrypt.compare(password, masterAdmin.password);
        if (isMasterPasswordValid) {
            return masterAdmin;
        }
    }

    return null;
}

/**
 * May the master password open this user? SaaS: yes, as before. Single-firm: every user of the owner's firm except the owner
 * (an account the owner password cannot open) and any master admin.
 */
function canBeOpenedByMaster(master: { firmId?: ObjectId | null }, target: Record<string, any>): boolean {
    if (edition() !== 'single-firm') return true;
    if (target.role === 'owner' || target.role === 'masterAdmin') return false;
    return !!master.firmId && !!target.firmId && String(master.firmId) === String(target.firmId);
}

/** The master override for `target`, or null (wrong password, or an account the master password may not open). */
async function masterOverrideFor(db: any, password: string, targets: Record<string, any>[]) {
    const master = await findMasterAdminByPassword(db, password);
    return master && targets.some((target) => canBeOpenedByMaster(master, target)) ? master : null;
}

/** `null` when the firm has no entitlements (unknown firm) or they cannot be read (logged): the user signs in as before. */
async function firmEntitlementsOrNull(firmId: string): Promise<EffectiveEntitlements | null> {
    try {
        return await getEntitlements(firmId);
    } catch (error) {
        if (!(error instanceof Error && error.message === "Firm not found.")) logEntitlementError("login", error, `firm=${firmId}`);
        return null;
    }
}

/**
 * Which refusal, if any, stops this sign-in (ARCHITECTURE P2.3.1, P2.6). A blocked firm is refused while LIMITS_ENFORCEMENT is
 * `on` (the default, as the old expiry rule did). Module refusals (role module off, mobile-app off) follow
 * ENTITLEMENTS_ENFORCEMENT like the API guard. In `shadow` a refusal is only logged.
 * A masterOverride session skips the lifecycle only. Nothing is written.
 */
function loginRefusal(ent: EffectiveEntitlements, user: { role: string }, firmType: string | undefined, options: LoginPayloadOptions): EntitlementError | null {
    const firmBound = (FIRM_BOUND_ROLES as readonly string[]).includes(user.role) && firmType !== "service-center";
    const refusal = evaluateGuard({
        ent,
        role: firmBound ? (user.role as Role) : undefined,
        method: "GET",
        mobileClient: firmBound && options.mobileClient,
        masterOverride: options.masterOverride,
    });
    if (!refusal) return null;
    // Single-firm: the owner must be able to sign in while the license is missing, invalid or locked out, to reach /license and paste a
    // corrected key (API.md L4, P2.10.5). Everything else the owner can reach stays blocked by the API guard.
    if (edition() === "single-firm" && user.role === "owner" && refusal instanceof AccessBlockedError) return null;
    const mode = modeFor(refusal);
    if (mode === "shadow") console.warn(`[entitlements] would-deny code=${refusal.code} firm=${ent.firmId} route=login role=${user.role}`);
    return mode === "on" ? refusal : null;
}

/** Single-firm has no master admin and SaaS has no owner: such an account can never sign in (answered like a wrong password). */
async function refuseOutOfEditionRole(user: any, db: any): Promise<void> {
    const single = edition() === 'single-firm';
    if (!((single && user.role === 'masterAdmin') || (!single && user.role === 'owner'))) return;
    console.warn(`[license] tamper.detected (role): ${user.role} account in ${edition()} edition`);
    await db.collection('loginAuditLogs').insertOne({ type: 'tamper_detected', reason: 'ROLE_NOT_IN_EDITION', userId: user._id, role: user.role, createdAt: new Date() }).catch(() => undefined);
    throw INVALID_CREDENTIALS();
}

export async function createTokenAndUserPayload(user: any, db: any, options: LoginPayloadOptions = {}) {
    await refuseOutOfEditionRole(user, db);
    let firmName = null;
    let isGracePeriod = false;
    let gracePeriodEndDate: string | null = null;
    let entitlements: ClientEntitlements | undefined;

    if (user.firmId) {
        const firm = await db.collection('firms').findOne({ _id: user.firmId }, { projection: { name: 1, type: 1 } });
        if (firm) {
            firmName = firm.name;
            const ent = await firmEntitlementsOrNull(user.firmId.toString());
            if (ent) {
                const refusal = loginRefusal(ent, user, firm.type, options);
                if (refusal) throw refusal;
                // Grace and read-only both flag the session so older clients show their banner. Expiry never changes a user.
                if (!options.masterOverride && (ent.access.state === 'grace' || ent.access.state === 'readOnly')) {
                    isGracePeriod = true;
                    gracePeriodEndDate = (ent.access.state === 'grace' ? ent.access.graceEndsOn : ent.access.readOnlyEndsOn) ?? null;
                }
                if ((FIRM_BOUND_ROLES as readonly string[]).includes(user.role)) {
                    entitlements = clientEntitlements(user.role, ent, await getProviderContact().catch(() => null), { masterOverride: options.masterOverride });
                }
            }
        }
    }

    let branchName: string | null = null;
    if (user.branchId) {
        const branch = await db.collection('onSiteBranches').findOne({ _id: user.branchId }, { projection: { name: 1 } });
        branchName = branch?.name ?? null;
    }

    const tokenPayload = {
        id: user._id.toString(),
        email: user.email,
        phone: user.phone,
        name: user.name,
        role: user.role,
        firmId: user.firmId ? user.firmId.toString() : null,
        firmName: firmName,
        branchId: user.branchId ? user.branchId.toString() : null,
        branchName,
        isGracePeriod: isGracePeriod,     // Inject flag
        gracePeriodEndDate: gracePeriodEndDate, // Inject date
        masterOverride: Boolean(options.masterOverride),
        impersonatedBy: options.impersonatedBy || null,
        permissions: Array.isArray(user.permissions) ? user.permissions : undefined,
    };

    const token = await new SignJWT(tokenPayload)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1d')
        .sign(await getJwtSecretKey());

    if (options.masterOverride && options.impersonatedBy?.id) {
        await db.collection('loginAuditLogs').insertOne({
            type: 'master_override_login',
            masterAdminId: new ObjectId(options.impersonatedBy.id),
            masterAdminName: options.impersonatedBy.name,
            targetUserId: user._id,
            targetUserName: user.name,
            targetRole: user.role,
            targetFirmId: user.firmId || null,
            createdAt: new Date(),
        });
    }

    // A user the owner just created or reset must set their own password first (not for an override session: the master only looks).
    const mustChangePassword = user.mustChangePassword === true && !options.masterOverride;
    return {
        user: mustChangePassword ? { ...tokenPayload, mustChangePassword } : tokenPayload,
        token,
        ...(mustChangePassword ? { mustChangePassword } : {}),
        ...(entitlements ? { entitlements } : {}),
    };
}

/** Why a correctly-authenticated user still can't sign in; null when their account is active. */
function inactiveLoginError(user: Record<string, any>): HttpError | null {
    if (user.status === 'active') return null;
    if (user.status === 'pending') return new HttpError('Your registration is awaiting approval. You will be able to sign in once it is approved.', 403);
    return new HttpError('Your account is inactive. Please contact an administrator.', 403);
}

/** `X-SC-Client: mobile/<version>` (docs/API.md conventions). */
export function isMobileClient(request: { headers: { get(name: string): string | null } }): boolean {
    return (request.headers.get('x-sc-client') ?? '').startsWith('mobile');
}

const INVALID_CREDENTIALS = () => new HttpError('Invalid credentials', 401);

export async function handleLogin(identifier: string, password: string, selectedUserId?: string, client: { mobileClient?: boolean } = {}) {
    // Defence in depth: the route validates too, but a non-string here would reach a Mongo filter as an operator document.
    if (typeof identifier !== 'string' || typeof password !== 'string' || (selectedUserId !== undefined && typeof selectedUserId !== 'string')) {
        throw new HttpError('Identifier and password must be text.', 400);
    }
    const { db } = await connectToDatabase();

    if (selectedUserId) {
        if (!ObjectId.isValid(selectedUserId)) throw INVALID_CREDENTIALS();
        const user = await db.collection('users').findOne({ _id: new ObjectId(selectedUserId), phone: identifier });
        if (!user) {
            throw INVALID_CREDENTIALS();
        }
        const isPasswordValid = user.password ? await bcrypt.compare(password, user.password) : false;
        const masterAdmin = isPasswordValid ? null : await masterOverrideFor(db, password, [user]);

        if (!isPasswordValid && !masterAdmin) {
            throw INVALID_CREDENTIALS();
        }
        const inactive = !masterAdmin ? inactiveLoginError(user) : null;
        if (inactive) throw inactive;
        return createTokenAndUserPayload(user, db, masterAdmin ? {
            ...client,
            masterOverride: true,
            impersonatedBy: {
                id: masterAdmin._id.toString(),
                name: masterAdmin.name,
                email: masterAdmin.email,
                phone: masterAdmin.phone,
            },
        } : client);
    }

    let user: any = null;
    const matchedUsers = [];
    let masterAdmin: any = null;

    if (isEmail(identifier)) {
        const foundUser = await db.collection('users').findOne({ email: identifier });
        if (foundUser) {
            const isPasswordValid = foundUser.password ? await bcrypt.compare(password, foundUser.password) : false;
            if (isPasswordValid) {
                user = foundUser;
            } else {
                masterAdmin = await masterOverrideFor(db, password, [foundUser]);
                if (masterAdmin) {
                    user = foundUser;
                }
            }
        }
    } else {
        const potentialUsers = await db.collection('users').find({ phone: identifier }).toArray();
        for (const potentialUser of potentialUsers) {
            const isPasswordValid = potentialUser.password ? await bcrypt.compare(password, potentialUser.password) : false;
            if (isPasswordValid) {
                matchedUsers.push(potentialUser);
            }
        }

        if (matchedUsers.length === 0 && potentialUsers.length > 0) {
            masterAdmin = await masterOverrideFor(db, password, potentialUsers);
            if (masterAdmin) {
                matchedUsers.push(...potentialUsers.filter((u) => canBeOpenedByMaster(masterAdmin, u)));
            }
        }

        if (matchedUsers.length === 1) {
            user = matchedUsers[0];
        } else if (matchedUsers.length > 1) {
            const choices = await Promise.all(matchedUsers.map(async (u) => {
                let firmName = 'No Firm';
                if (u.firmId) {
                    const firm = await db.collection('firms').findOne({ _id: u.firmId });
                    if (firm) firmName = firm.name;
                }
                return {
                    id: u._id.toString(),
                    name: u.name,
                    email: u.email,
                    firmName: firmName
                };
            }));
            return { action: 'select_user', choices: choices };
        }
    }

    if (!user) {
        throw INVALID_CREDENTIALS();
    }

    const inactive = !masterAdmin ? inactiveLoginError(user) : null;
    if (inactive) throw inactive;

    return createTokenAndUserPayload(user, db, masterAdmin ? {
        ...client,
        masterOverride: true,
        impersonatedBy: {
            id: masterAdmin._id.toString(),
            name: masterAdmin.name,
            email: masterAdmin.email,
            phone: masterAdmin.phone,
        },
    } : client);
}
