// lib/services/firm.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId, type ClientSession } from "mongodb";
import bcrypt from "bcrypt";

import { lifecycle } from "@/lib/entitlements/lifecycle";
import { LEGACY_ADVANCED, LEGACY_BASIC, builtInTemplate, isLegacyKey } from "@/lib/entitlements/templates";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import { setFirmExpiryFromInstant } from "@/lib/services/firmAccess.service";
import { applyTemplateToFirm, getFirmEntitlements, setFirmOverrides } from "@/lib/services/plan.service";

const DEFAULT_LIFECYCLE = builtInTemplate(LEGACY_BASIC)!.lifecycle;

// --- READ ---
export async function getAllFirms() {
    const { db } = await connectToDatabase();
    const firms = await db.collection('firms').aggregate([
        {
            $match: { type: 'distributor' } // Only get distributors
        },
        {
            $lookup: {
                from: 'users',
                localField: '_id',
                foreignField: 'firmId',
                as: 'users'
            }
        },
        {
            $lookup: {
                from: 'users',
                localField: 'adminId',
                foreignField: '_id',
                as: 'adminInfo'
            }
        },
        {
            $unwind: {
                path: "$adminInfo",
                preserveNullAndEmptyArrays: true // Keep firms even if admin user is missing
            }
        },
        {
            $addFields: {
                employeeCount: {
                    $size: {
                        // Ensure 'users' is an array before filtering
                        $filter: { input: { $ifNull: ['$users', []] }, as: 'user', cond: { $eq: ['$$user.role', 'employee'] } }
                    }
                }
            }
        },
        {
            $project: {
                // Keep _id as ObjectId until the very end if possible, or handle potential errors
                _id: 1, // Keep ObjectId for now
                name: 1,
                address: 1,
                phone: 1,
                email: 1,
                website: 1,
                type: 1,
                adminId: 1, // Keep as ObjectId or null
                adminName: { $ifNull: ['$adminInfo.name', 'N/A'] },
                employeeCount: 1,
                registrationDate: { $ifNull: ["$createdAt", new Date()] },
                subscriptionTier: { $ifNull: ['$subscriptionTier', 'basic'] },
                subscriptionStatus: { $ifNull: ['$subscriptionStatus', 'active'] },
                lifecycleConfig: '$entitlements.lifecycle',
                subscriptionExpiryDate: '$subscriptionExpiryDate',
                enableWhatsApp: { $ifNull: ['$enableWhatsApp', false] },
                accessibleTallyCollections: { $ifNull: ['$accessibleTallyCollections', []] } // Include new field
            }
        }
    ]).toArray();

    // Convert ObjectId to string safely at the application level
    const now = new Date();
    return firms.map(({ lifecycleConfig, ...firm }) => ({
        ...firm,
        // Same lifecycle rule as login and the guard: only a blocked firm shows as inactive (grace and read-only still work).
        subscriptionStatus: lifecycle(firm.subscriptionExpiryDate, lifecycleConfig ?? DEFAULT_LIFECYCLE, now).state === 'blocked' ? 'inactive' : 'active',
        id: firm._id.toString(), // Convert _id here
        adminId: firm.adminId ? firm.adminId.toString() : null // Convert adminId here if it exists
    }));
}

export async function getAllServiceCenters() {
    const { db } = await connectToDatabase();
    const serviceCenters = await db.collection('firms').aggregate([
        {
            $match: { type: 'service-center' }
        },
        {
            $lookup: {
                from: 'users',
                localField: 'adminId',
                foreignField: '_id',
                as: 'adminInfo'
            }
        },
        {
            $unwind: {
                path: "$adminInfo",
                preserveNullAndEmptyArrays: true // Keep centers even if admin user is missing
            }
        },
        {
            $project: {
                 // Keep _id as ObjectId until the very end if possible
                _id: 1, // Keep ObjectId for now
                name: 1,
                address: 1,
                phone: 1,
                email: 1,
                website: 1,
                type: 1,
                adminId: 1, // Keep as ObjectId or null
                adminName: { $ifNull: ['$adminInfo.name', 'N/A'] },
                registrationDate: { $ifNull: ["$createdAt", new Date()] },
                 // Use adminInfo status if available, otherwise check subscription
                status: { $ifNull: ['$adminInfo.status', 'inactive'] }, // Show admin status primarily
                subscriptionTier: { $ifNull: ['$subscriptionTier', 'basic'] },
                // Service centers are free tenants: an expiry date no longer makes them inactive.
                subscriptionStatus: { $ifNull: ['$subscriptionStatus', 'active'] },
                subscriptionExpiryDate: '$subscriptionExpiryDate',
                enableWhatsApp: { $ifNull: ['$enableWhatsApp', false] },
                accessibleTallyCollections: { $ifNull: ['$accessibleTallyCollections', []] } // Include new field
            }
        }
    ]).toArray();

     // Convert ObjectId to string safely at the application level
    return serviceCenters.map(sc => ({
        ...sc,
        id: sc._id.toString(), // Convert _id here
        adminId: sc.adminId ? sc.adminId.toString() : null // Convert adminId here if it exists
    }));
}


// --- UPDATE ---
export async function updateFirm(firmId: string, updateData: any) {
    const { db } = await connectToDatabase();
    // Exclude subscription fields from general update
    const { subscriptionTier, subscriptionExpiryDate, subscriptionStatus, enableWhatsApp, accessibleTallyCollections, ...restUpdateData } = updateData;

    // Validate firmId before converting
    if (!ObjectId.isValid(firmId)) {
        throw new Error("Invalid Firm ID format provided for update.");
    }

    const result = await db.collection("firms").updateOne(
        { _id: new ObjectId(firmId) },
        { $set: restUpdateData }
    );
    if (result.matchedCount === 0) throw new Error("Firm not found.");
    return true;
}

/**
 * Legacy `PUT /master-admin/firms/[id]/subscription` adapter (kept for old Android builds and the web Tally tab).
 * Only the fields that are present are applied; nothing is reset. Never writes to `users`.
 *  - expiry: as `PUT …/access` (the day of the given instant, end of day in the business timezone); `null` clears it;
 *  - enableWhatsApp: the M18 override, only when it differs from the firm's current value;
 *  - tier: switches between the Legacy templates, and only for a firm that is on one;
 *  - accessibleTallyCollections: a setting, stored as given.
 * A service center takes only the expiry (stored, audited, never locks it out) and the Tally list; see the branch below.
 */
export async function updateFirmSubscriptionDetails(
    firmId: string,
    changes: {
        subscriptionTier?: 'basic' | 'advanced';
        subscriptionExpiryDate?: Date | null;
        enableWhatsApp?: boolean;
        accessibleTallyCollections?: string[];
    },
    context: AuditContext
) {
    const { db } = await connectToDatabase();
    if (!ObjectId.isValid(firmId)) {
        throw new Error("Invalid Firm ID format provided for subscription update.");
    }
    const firm = await db.collection('firms').findOne({ _id: new ObjectId(firmId) }, { projection: { plan: 1, subscriptionTier: 1, type: 1 } });
    if (!firm) throw new Error("Firm not found.");

    // A service center has fixed entitlements (resolver.ts): no plan, so a tier or a WhatsApp switch would change nothing and is
    // not stored. Only the end date and the Tally list are saved, together or not at all. Never changes a user.
    if (firm.type === 'service-center') {
        const saveTally = async (session?: ClientSession) => {
            if (changes.accessibleTallyCollections !== undefined) {
                await db.collection('firms').updateOne({ _id: firm._id }, { $set: { accessibleTallyCollections: changes.accessibleTallyCollections } }, { session });
            }
        };
        if (changes.subscriptionExpiryDate !== undefined) {
            await setFirmExpiryFromInstant(firmId, changes.subscriptionExpiryDate, context, undefined, { allowServiceCenter: true, alsoInTransaction: saveTally });
        } else await saveTally();
        return true;
    }

    if (changes.subscriptionTier) {
        const targetKey = changes.subscriptionTier === 'advanced' ? LEGACY_ADVANCED : LEGACY_BASIC;
        const currentKey: string = firm.plan?.templateKey ?? (firm.subscriptionTier === 'advanced' ? LEGACY_ADVANCED : LEGACY_BASIC);
        if (isLegacyKey(currentKey) && currentKey !== targetKey) {
            await applyTemplateToFirm(firmId, { templateKey: targetKey, clearOverrides: false }, context);
        }
    }
    if (changes.enableWhatsApp !== undefined) {
        const current = await getFirmEntitlements(firmId);
        if (current.modules['whatsapp-notifications'] !== changes.enableWhatsApp) {
            await setFirmOverrides(firmId, { modules: { 'whatsapp-notifications': changes.enableWhatsApp } }, context);
        }
    }
    if (changes.subscriptionExpiryDate !== undefined) {
        await setFirmExpiryFromInstant(firmId, changes.subscriptionExpiryDate, context);
    }
    if (changes.accessibleTallyCollections !== undefined) {
        await db.collection('firms').updateOne({ _id: new ObjectId(firmId) }, { $set: { accessibleTallyCollections: changes.accessibleTallyCollections } });
    }
    return true;
}

/**
 * Retrieves firm details including the persistent monthly request count.
 * @param firmId - The ID of the firm.
 */
export async function getFirmDetails(firmId: string) {
    const { db } = await connectToDatabase();
    if (!ObjectId.isValid(firmId)) {
        throw new Error("Invalid firm ID format.");
    }

    // UPDATED: Fetch the stored monthlyRequestCount directly from the database
    // instead of calculating it dynamically from service requests.
    const firm = await db.collection('firms').findOne(
        { _id: new ObjectId(firmId) },
        { 
            projection: { 
                name: 1, 
                address: 1, 
                email: 1, 
                phone: 1, 
                type: 1, 
                subscriptionTier: 1, 
                subscriptionExpiryDate: 1, 
                monthlyRequestCount: 1 // Fetch the persisted count
            } 
        }
    );

    if (!firm) {
        throw new Error("Firm not found.");
    }

    // Return the firm with the stored count (defaulting to 0 if undefined)
    return { ...firm, monthlyRequestCount: firm.monthlyRequestCount ?? 0 };
}

// --- ADMIN MANAGEMENT ---
export async function getAllFirmAdmins() {
    const { db } = await connectToDatabase();
    const admins = await db.collection('users').aggregate([
        { $match: { role: 'firmAdmin' } },
        {
            $lookup: {
                from: 'firms',
                localField: 'firmId',
                foreignField: '_id',
                as: 'firmDetails'
            }
        },
        { $unwind: { path: "$firmDetails", preserveNullAndEmptyArrays: true } },
        {
            $project: {
                id: { $toString: '$_id' }, // Convert _id here
                _id: 0,
                name: 1,
                email: 1,
                phone: 1,
                role: 1,
                status: 1,
                firmName: { $ifNull: ['$firmDetails.name', 'N/A'] },
                createdAt: 1
            }
        }
    ]).toArray();
    return admins;
}

export async function updateFirmAdmin(adminId: string, updateData: any) {
    const { db } = await connectToDatabase();
     // Exclude status from general update if present
    const { status, ...restUpdateData } = updateData;

     // Validate adminId
    if (!ObjectId.isValid(adminId)) {
        throw new Error("Invalid Admin ID format provided for update.");
    }

    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(adminId), role: "firmAdmin" },
        { $set: restUpdateData }
    );
    if (result.matchedCount === 0) throw new Error("Firm admin not found.");
    return true;
}

export async function updateFirmAdminPassword(adminId: string, password: string) {
    const { db } = await connectToDatabase();

     // Validate adminId
    if (!ObjectId.isValid(adminId)) {
        throw new Error("Invalid Admin ID format provided for password update.");
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(adminId), role: "firmAdmin" },
        { $set: { password: hashedPassword } }
    );
    if (result.matchedCount === 0) throw new Error("Firm admin not found.");
    return true;
}

export async function updateFirmAdminStatus(adminId: string, status: 'active' | 'inactive') {
    const { db } = await connectToDatabase();

     // Validate adminId
    if (!ObjectId.isValid(adminId)) {
        throw new Error("Invalid Admin ID format provided for status update.");
    }

    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(adminId), role: "firmAdmin" },
        { $set: { status } }
    );
    if (result.matchedCount === 0) throw new Error("Firm admin not found.");

    // Also update associated firm status if necessary
    const adminUser = await db.collection('users').findOne({ _id: new ObjectId(adminId) });
    if (adminUser?.firmId) {
         // Validate firmId before using it
        if (!ObjectId.isValid(adminUser.firmId)) {
             console.error(`Admin user ${adminId} has an invalid firmId: ${adminUser.firmId}`);
             // Decide how to handle this - maybe just skip the firm update or throw an error
             // For now, let's skip updating the firm/employees if the firmId is invalid
        } else {
            // Find the firm to check its current subscription status
            const firm = await db.collection('firms').findOne({ _id: adminUser.firmId });

            // Only update firm/employee status if the firm exists
            if (firm) {
                // Update firm's subscriptionStatus *only if* the admin is being activated
                // and the subscription isn't already inactive due to expiry
                if (status === 'active' && firm.subscriptionStatus !== 'inactive') {
                    await db.collection('firms').updateOne(
                        { _id: adminUser.firmId },
                        { $set: { subscriptionStatus: 'active' } }
                    );
                    // Reactivate employees only if admin is active AND subscription is active
                    await db.collection('users').updateMany(
                        { firmId: adminUser.firmId, role: 'employee' },
                        { $set: { status: 'active' } }
                    );
                }
                // If admin is becoming inactive, deactivate firm and employees regardless of subscription
                else if (status === 'inactive') {
                     await db.collection('firms').updateOne(
                        { _id: adminUser.firmId },
                        { $set: { subscriptionStatus: 'inactive' } } // Mark firm as inactive too
                    );
                    await db.collection('users').updateMany(
                        { firmId: adminUser.firmId }, // Deactivate *all* users of the firm
                        { $set: { status: 'inactive' } }
                    );
                }
            }
        }
    }


    return true;
}