import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { phoneMatchFilter } from "@/lib/utils/phone";
import { allowedFirmIds } from "@/lib/services/crossTenantAccess";

export async function getAllCustomers() {
    const { db } = await connectToDatabase();
    const customers = await db.collection('users').find(
        { role: 'customer' },
        { projection: { password: 0 } }
    ).toArray();
    return customers.map(c => ({...c, id: c._id.toString()}));
}

export async function updateCustomer(customerId: string, updateData: any) {
    const { db } = await connectToDatabase();
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(customerId), role: "customer" },
        { $set: updateData }
    );
    if (result.matchedCount === 0) throw new Error("Customer not found.");
    return true;
}

export async function updateCustomerPassword(customerId: string, password: string) {
    const { db } = await connectToDatabase();
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(customerId), role: "customer" },
        { $set: { password: hashedPassword } }
    );
    if (result.matchedCount === 0) throw new Error("Customer not found.");
    return true;
}

export async function updateCustomerStatus(customerId: string, status: 'active' | 'inactive') {
    const { db } = await connectToDatabase();
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(customerId), role: "customer" },
        { $set: { status } }
    );
    if (result.matchedCount === 0) throw new Error("Customer not found.");
    return true;
}

/**
 * A signed-in customer's own RMAs, scoped by their own phone (looked up fresh
 * from their user record, not trusted from the token) rather than a query
 * param — unlike /api/public/service-requests, which matches any phone
 * anyone types in with no session check at all. Includes rmaSlipUrl and
 * finalChallanUrl, which the public lookup deliberately omits.
 */
export async function getMyServiceRequests(userId: string) {
    const { db } = await connectToDatabase();
    const user = await db.collection("users").findOne({ _id: new ObjectId(userId) }, { projection: { phone: 1 } });
    if (!user?.phone) return [];

    const contacts = await db.collection("contacts").find(phoneMatchFilter(user.phone)).toArray();
    if (contacts.length === 0) return [];
    const contactIds = contacts.map((c) => c._id);

    // Only firms whose customer portal is on and that are not blocked (P2.3.5). Logins are never refused for this.
    const firmIds = await db.collection("serviceRequests").distinct("firmId", { contactId: { $in: contactIds } });
    const allowed = await allowedFirmIds(firmIds, { module: "customer-portal", route: "customer/service-requests", role: "customer" });
    const visibleFirmIds = firmIds.filter((id) => allowed.has(String(id)));

    return db.collection("serviceRequests").aggregate([
        { $match: { contactId: { $in: contactIds }, firmId: { $in: visibleFirmIds } } },
        { $sort: { createdAt: -1 } },
        { $lookup: { from: "contacts", localField: "contactId", foreignField: "_id", as: "requesterInfo" } },
        { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
        { $lookup: { from: "firms", localField: "firmId", foreignField: "_id", as: "firmInfo" } },
        { $unwind: { path: "$firmInfo", preserveNullAndEmptyArrays: true } },
        {
            $project: {
                id: { $toString: "$_id" },
                _id: 0,
                rmaCode: 1,
                status: 1,
                createdAt: 1,
                updatedAt: 1,
                rmaSlipUrl: 1,
                finalChallanUrl: 1,
                servicedProducts: {
                    $map: {
                        input: "$servicedProducts",
                        as: "p",
                        in: { productName: "$$p.productName", model: "$$p.model", items: "$$p.items" },
                    },
                },
                requesterInfo: { name: "$requesterInfo.name", phone: "$requesterInfo.phone" },
                firmInfo: { name: "$firmInfo.name", address: "$firmInfo.address", phone: "$firmInfo.phone" },
            },
        },
    ]).toArray();
}
