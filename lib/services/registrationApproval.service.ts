import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError, optionalString } from "@/lib/security/validation";
import { parseInitialPayment, parsePositiveMonths, recordInitialPayment, subscriptionExpiryFrom } from "@/lib/services/register.service";

const SELF_REGISTERED_ROLES = ["firmAdmin", "service-center"];

/** Public firm / service-center sign-ups still waiting for a master admin, newest first. Never includes password hashes. */
export async function listPendingRegistrations() {
    const { db } = await connectToDatabase();
    const users = await db
        .collection("users")
        .aggregate([
            { $match: { status: "pending", role: { $in: SELF_REGISTERED_ROLES } } },
            { $sort: { createdAt: -1 } },
            { $lookup: { from: "firms", localField: "firmId", foreignField: "_id", as: "firm" } },
            { $unwind: { path: "$firm", preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    _id: 0,
                    userId: { $toString: "$_id" },
                    firmId: { $toString: "$firmId" },
                    role: 1,
                    adminName: "$name",
                    adminEmail: "$email",
                    adminPhone: "$phone",
                    firmName: "$firm.name",
                    firmEmail: "$firm.email",
                    firmPhone: "$firm.phone",
                    address: "$firm.address",
                    website: "$firm.website",
                    createdAt: 1,
                },
            },
        ])
        .toArray();
    return users;
}

async function loadPending(db: Awaited<ReturnType<typeof connectToDatabase>>["db"], userId: ObjectId) {
    const user = await db.collection("users").findOne({ _id: userId, status: "pending", role: { $in: SELF_REGISTERED_ROLES } });
    if (!user) throw new HttpError("No pending registration found for this user.", 404);
    return user;
}

/** Activates the account and its firm and starts the subscription clock now. */
export async function approvePendingRegistration(userId: ObjectId, masterAdminId: ObjectId, body: Record<string, unknown>) {
    const months = parsePositiveMonths(body.subscriptionValidity);
    const initialPayment = parseInitialPayment(body.initialPayment);

    const { db } = await connectToDatabase();
    const user = await loadPending(db, userId);
    const now = new Date();

    // Claim the pending user first: a second click / tab finds nothing to claim and records nothing twice.
    const claimed = await db.collection("users").updateOne(
        { _id: userId, status: "pending" },
        { $set: { status: "active", approvedAt: now, approvedByUserId: masterAdminId, updatedAt: now } }
    );
    if (claimed.modifiedCount !== 1) throw new HttpError("No pending registration found for this user.", 404);

    if (user.firmId) {
        await db.collection("firms").updateOne(
            { _id: user.firmId },
            { $set: { subscriptionStatus: "active", subscriptionExpiryDate: subscriptionExpiryFrom(now, months) } }
        );
        if (initialPayment) {
            await recordInitialPayment(db, user.firmId, masterAdminId, initialPayment, now);
        }
    }
    return { message: "Registration approved. The account can now sign in." };
}

/** Keeps the records (so the email / phone stay reserved and the decision is auditable) but the account can never sign in. */
export async function rejectPendingRegistration(userId: ObjectId, masterAdminId: ObjectId, body: Record<string, unknown>) {
    const reason = optionalString(body.reason, "Reason", 500);
    const { db } = await connectToDatabase();
    const user = await loadPending(db, userId);
    const now = new Date();

    if (user.firmId) {
        await db.collection("firms").updateOne({ _id: user.firmId }, { $set: { subscriptionStatus: "inactive" } });
    }
    await db.collection("users").updateOne(
        { _id: userId, status: "pending" },
        { $set: { status: "rejected", rejectedAt: now, rejectedByUserId: masterAdminId, ...(reason ? { rejectionReason: reason } : {}), updatedAt: now } }
    );
    return { message: "Registration rejected." };
}
