// lib/services/firm.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { Firm } from "@/lib/models/firm.model"; // Import the Firm model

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
                subscriptionStatus: {
                     $cond: {
                         // Check if expiryDate exists and is in the past
                         if: { $and: [ "$subscriptionExpiryDate", { $gt: [ new Date(), "$subscriptionExpiryDate" ] } ] },
                         then: "inactive",
                         // Otherwise, use stored status or default to active
                         else: { $ifNull: ['$subscriptionStatus', 'active'] }
                     }
                 },
                subscriptionExpiryDate: '$subscriptionExpiryDate',
                enableWhatsApp: { $ifNull: ['$enableWhatsApp', false] },
                accessibleTallyCollections: { $ifNull: ['$accessibleTallyCollections', []] } // Include new field
            }
        }
    ]).toArray();

    // Convert ObjectId to string safely at the application level
    return firms.map(firm => ({
        ...firm,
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
                 subscriptionStatus: {
                     $cond: {
                          // Check if expiryDate exists and is in the past
                         if: { $and: [ "$subscriptionExpiryDate", { $gt: [ new Date(), "$subscriptionExpiryDate" ] } ] },
                         then: "inactive",
                         // Otherwise, use stored status or default to active
                         else: { $ifNull: ['$subscriptionStatus', 'active'] }
                     }
                 },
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

// --- MODIFIED: Renamed and updated function to handle tier, expiry, WhatsApp, and Tally collections ---
export async function updateFirmSubscriptionDetails(
    firmId: string, 
    subscriptionTier: 'basic' | 'advanced', 
    subscriptionExpiryDate: Date | null,
    enableWhatsApp: boolean | undefined,
    accessibleTallyCollections: string[] | undefined // <-- ADD new parameter
) {
    const { db } = await connectToDatabase();

     // Validate firmId before converting
    if (!ObjectId.isValid(firmId)) {
        throw new Error("Invalid Firm ID format provided for subscription update.");
    }

    let subscriptionStatus: Firm['subscriptionStatus'] = 'active'; // Default to active
    // Check if expiry date is provided AND if it's in the past
    if (subscriptionExpiryDate && new Date() > subscriptionExpiryDate) {
        subscriptionStatus = 'inactive';
    }

    const updatePayload: Partial<Firm> = {
        subscriptionTier,
        subscriptionExpiryDate: subscriptionExpiryDate ?? undefined,
        subscriptionStatus,
        enableWhatsApp: enableWhatsApp ?? false,
        accessibleTallyCollections: accessibleTallyCollections ?? [], // <-- ADD THIS LINE
    };


    const result = await db.collection<Firm>("firms").updateOne(
        { _id: new ObjectId(firmId) },
        { $set: updatePayload }
    );

    if (result.matchedCount === 0) throw new Error("Firm not found.");

    // Update associated users' status based on the new subscription status
    const newStatus = subscriptionStatus === 'active' ? 'active' : 'inactive';
    await db.collection('users').updateMany(
        { firmId: new ObjectId(firmId) },
        { $set: { status: newStatus } }
    );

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