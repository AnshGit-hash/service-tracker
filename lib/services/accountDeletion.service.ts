import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { notifyInquiryReceived } from "@/lib/services/notification-events";

export type AccountDeletionResult = { status: "deleted" } | { status: "requested" };

export class AccountDeletionError extends Error {
    constructor(message: string, public statusCode: number) {
        super(message);
    }
}

// Accounts nobody else depends on are erased on the spot. A firm admin / service centre owns a whole
// firm's records and subscription, so for those the in-app action files a request the platform team
// completes (App Store 5.1.1(v) / Play's account-deletion policy allow that, as long as the user can
// start it from inside the app).
const IMMEDIATE_ROLES = ["customer", "employee", "engineer"];
// A branch manager is the only login of an on-site service center, so removing it is not instant either.
const REQUEST_ROLES = ["firmAdmin", "service-center", "branchManager"];

export async function deleteOwnAccount(userId: string, password: string): Promise<AccountDeletionResult> {
    const { db } = await connectToDatabase();
    const _id = new ObjectId(userId);
    const user = await db.collection("users").findOne({ _id });
    if (!user || user.status !== "active") throw new AccountDeletionError("Account not found.", 404);

    if (user.role === "masterAdmin") {
        throw new AccountDeletionError("The platform owner account can't be deleted from the app.", 403);
    }
    if (!IMMEDIATE_ROLES.includes(user.role) && !REQUEST_ROLES.includes(user.role)) {
        throw new AccountDeletionError("This account type can't be deleted from the app.", 403);
    }

    // A wrong password is a 400 (401 would make the apps think the session expired), and guesses are limited.
    await enforceRateLimits(
        [{ scope: "delete-account:user", subject: userId, limit: 10, windowSeconds: 900 }],
        "Too many attempts. Please try again later."
    );
    const passwordOk = user.password ? await bcrypt.compare(password, user.password) : false;
    if (!passwordOk) throw new AccountDeletionError("That password is incorrect.", 400);

    if (REQUEST_ROLES.includes(user.role)) {
        const firm = user.firmId ? await db.collection("firms").findOne({ _id: user.firmId }, { projection: { name: 1 } }) : null;
        const message = `Account deletion request from ${user.name} (${user.role}${firm?.name ? `, ${firm.name}` : ""}). Deleting this account removes access to the firm's data; confirm with the owner before doing so.`;
        const alreadyPending = await db.collection("inquiries").findOne({ deletionRequestUserId: _id, status: { $ne: "resolved" } });
        if (!alreadyPending) {
            const now = new Date();
            const result = await db.collection("inquiries").insertOne({
                name: user.name,
                email: user.email,
                phone: user.phone,
                message,
                type: "general_inquiry",
                status: "pending",
                firmName: firm?.name,
                deletionRequestUserId: _id,
                createdAt: now,
                updatedAt: now,
            });
            await notifyInquiryReceived({ _id: result.insertedId, name: user.name, firmName: firm?.name, type: "general_inquiry" });
        }
        return { status: "requested" };
    }

    if (user.role === "engineer") {
        const openJobs = await db.collection("onSiteRequests").countDocuments({
            assignedEngineerId: _id,
            status: { $nin: ["closed", "cancelled"] },
        });
        if (openJobs > 0) {
            throw new AccountDeletionError("You still have open on-site jobs. Ask your firm to reassign or close them first.", 409);
        }
    }

    // Anonymise rather than remove the document: RMAs, tickets and status history elsewhere point at this
    // id, and those are the firm's business records. Everything that identifies the person goes, and the
    // login can no longer be used (inactive, random password, placeholder email/phone).
    const tag = _id.toString();
    await db.collection("users").updateOne(
        { _id },
        {
            $set: {
                name: "Deleted user",
                email: `deleted-${tag}@deleted.invalid`,
                phone: `deleted-${tag}`,
                password: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10),
                status: "inactive",
                deletedAt: new Date(),
            },
            $unset: { address: "", area: "", pincode: "", permissions: "" },
        }
    );
    await Promise.all([
        db.collection("notifications").deleteMany({ recipientUserId: _id }),
        db.collection("loginOtps").deleteMany({ userId: _id }),
    ]);
    return { status: "deleted" };
}
