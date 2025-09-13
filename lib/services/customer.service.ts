import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";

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
