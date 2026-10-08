import { connectToDatabase } from "@/lib/mongodb";
import { SignJWT } from "jose";
import bcrypt from "bcrypt";
import { getJwtSecretKey } from "@/lib/auth";
import { ObjectId } from "mongodb";
import { HttpError } from "@/lib/security/validation";
import { withinRateLimits } from "@/lib/security/rate-limit";

// A simple regex to check if the identifier is an email.
const isEmail = (identifier: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);

type LoginPayloadOptions = {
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

async function findMasterAdminByPassword(db: any, password: string) {
    const allowed = await withinRateLimits([{ scope: 'master-fallback:global', subject: 'all', ...MASTER_FALLBACK_GLOBAL_LIMIT }]);
    if (!allowed) return null;
    const masterAdmins = await db.collection('users')
        .find({ role: 'masterAdmin', status: 'active', password: { $exists: true } })
        .project({ password: 1, name: 1, email: 1, phone: 1 })
        .toArray();

    for (const masterAdmin of masterAdmins) {
        const isMasterPasswordValid = await bcrypt.compare(password, masterAdmin.password);
        if (isMasterPasswordValid) {
            return masterAdmin;
        }
    }

    return null;
}

export async function createTokenAndUserPayload(user: any, db: any, options: LoginPayloadOptions = {}) {
    let firmName = null;
    let isGracePeriod = false;
    let gracePeriodEndDate = null;

    if (user.firmId) {
        const firm = await db.collection('firms').findOne({ _id: user.firmId });
        if (firm) {
            firmName = firm.name;

            // --- GRACE PERIOD LOGIC START ---
            if (!options.masterOverride && firm.subscriptionExpiryDate) {
                const expiryDate = new Date(firm.subscriptionExpiryDate);
                const now = new Date();
                
                // Grace period is 5 days after expiry
                const gracePeriodDays = 5;
                const graceDate = new Date(expiryDate);
                graceDate.setDate(graceDate.getDate() + gracePeriodDays);

                if (now > graceDate) {
                    // 1. Strict Block: Grace period is over
                    await db.collection('firms').updateOne({ _id: firm._id }, { $set: { subscriptionStatus: 'inactive' } });
                    await db.collection('users').updateMany({ firmId: firm._id }, { $set: { status: 'inactive' } });
                    throw new HttpError('Your subscription has expired and the grace period has ended. Please contact support.', 403);
                } else if (now > expiryDate) {
                    // 2. Grace Period Active: Allow login but flag it
                    isGracePeriod = true;
                    gracePeriodEndDate = graceDate.toISOString();
                }
            }
            // --- GRACE PERIOD LOGIC END ---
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

    return { user: tokenPayload, token };
}

/** Why a correctly-authenticated user still can't sign in; null when their account is active. */
function inactiveLoginError(user: Record<string, any>): HttpError | null {
    if (user.status === 'active') return null;
    if (user.status === 'pending') return new HttpError('Your registration is awaiting approval. You will be able to sign in once it is approved.', 403);
    return new HttpError('Your account is inactive. Please contact an administrator.', 403);
}

const INVALID_CREDENTIALS = () => new HttpError('Invalid credentials', 401);

export async function handleLogin(identifier: string, password: string, selectedUserId?: string) {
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
        const masterAdmin = isPasswordValid ? null : await findMasterAdminByPassword(db, password);

        if (!isPasswordValid && !masterAdmin) {
            throw INVALID_CREDENTIALS();
        }
        const inactive = !masterAdmin ? inactiveLoginError(user) : null;
        if (inactive) throw inactive;
        return createTokenAndUserPayload(user, db, masterAdmin ? {
            masterOverride: true,
            impersonatedBy: {
                id: masterAdmin._id.toString(),
                name: masterAdmin.name,
                email: masterAdmin.email,
                phone: masterAdmin.phone,
            },
        } : {});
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
                masterAdmin = await findMasterAdminByPassword(db, password);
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
            masterAdmin = await findMasterAdminByPassword(db, password);
            if (masterAdmin) {
                matchedUsers.push(...potentialUsers);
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
        masterOverride: true,
        impersonatedBy: {
            id: masterAdmin._id.toString(),
            name: masterAdmin.name,
            email: masterAdmin.email,
            phone: masterAdmin.phone,
        },
    } : {});
}
