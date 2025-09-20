import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";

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
                preserveNullAndEmptyArrays: true
            }
        },
        {
            $addFields: {
                employeeCount: {
                    $size: {
                        $filter: { input: '$users', as: 'user', cond: { $eq: ['$$user.role', 'employee'] } }
                    }
                }
            }
        },
        {
            $project: {
                _id: { $toString: '$_id' },
                name: 1,
                address: 1,
                phone: 1,
                email: 1,
                website: 1,
                type: 1,
                adminId: { $ifNull: [{ $toString: '$adminId' }, null] },
                adminName: { $ifNull: ['$adminInfo.name', 'N/A'] },
                employeeCount: 1,
                registrationDate: { $ifNull: ["$createdAt", new Date()] },
                status: { $literal: "active" }, // Assuming a default status if not stored
                subscriptionTier: { $ifNull: ['$subscriptionTier', 'basic'] }
            }
        }
    ]).toArray();
    
    return firms.map(firm => ({ id: firm._id, ...firm }));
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
                preserveNullAndEmptyArrays: true
            }
        },
        {
            $project: {
                _id: { $toString: '$_id' },
                name: 1,
                address: 1,
                phone: 1,
                email: 1,
                website: 1,
                type: 1,
                adminId: { $ifNull: [{ $toString: '$adminId' }, null] },
                adminName: { $ifNull: ['$adminInfo.name', 'N/A'] },
                registrationDate: { $ifNull: ["$createdAt", new Date()] },
                status: "$adminInfo.status"
            }
        }
    ]).toArray();
    
    return serviceCenters.map(sc => ({ id: sc._id, ...sc }));
}


// --- UPDATE ---
export async function updateFirm(firmId: string, updateData: any) {
    const { db } = await connectToDatabase();
    const result = await db.collection("firms").updateOne(
        { _id: new ObjectId(firmId) },
        { $set: updateData }
    );
    if (result.matchedCount === 0) throw new Error("Firm not found.");
    return true;
}

export async function updateFirmSubscription(firmId: string, subscriptionTier: 'basic' | 'advanced') {
    const { db } = await connectToDatabase();
    const result = await db.collection("firms").updateOne(
        { _id: new ObjectId(firmId) },
        { $set: { subscriptionTier: subscriptionTier } }
    );
    if (result.matchedCount === 0) throw new Error("Firm not found.");
    return true;
}

export async function getFirmDetails(firmId: string) {
    const { db } = await connectToDatabase();
    if (!ObjectId.isValid(firmId)) {
        throw new Error("Invalid firm ID format.");
    }

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const endOfMonth = new Date(startOfMonth);
    endOfMonth.setMonth(endOfMonth.getMonth() + 1);

    const monthlyRequestCount = await db.collection('serviceRequests').countDocuments({
        firmId: new ObjectId(firmId),
        createdAt: { $gte: startOfMonth, $lt: endOfMonth },
    });

    const firm = await db.collection('firms').findOne(
        { _id: new ObjectId(firmId) },
        { projection: { name: 1, address: 1, email: 1, phone: 1, type: 1, subscriptionTier: 1, subscriptionExpiryDate: 1 } }
    );
    if (!firm) {
        throw new Error("Firm not found.");
    }
    return { ...firm, monthlyRequestCount };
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
                id: { $toString: '$_id' },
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
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(adminId), role: "firmAdmin" },
        { $set: updateData }
    );
    if (result.matchedCount === 0) throw new Error("Firm admin not found.");
    return true;
}

export async function updateFirmAdminPassword(adminId: string, password: string) {
    const { db } = await connectToDatabase();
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
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(adminId), role: "firmAdmin" },
        { $set: { status } }
    );
    if (result.matchedCount === 0) throw new Error("Firm admin not found.");
    return true;
}