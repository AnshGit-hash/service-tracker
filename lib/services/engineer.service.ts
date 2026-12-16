import { withLimitSlot } from "@/lib/entitlements/limits";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import { type User } from "@/lib/models/user.model";

/**
 * Fetches all engineers for a given firm.
 * @param {string} firmId - The ID of the firm.
 * @returns {Promise<Omit<User, 'password'>[]>} A list of engineers.
 */
export async function getEngineersByFirm(firmId: string): Promise<Omit<User, 'password'>[]> {
    const { db } = await connectToDatabase();
    const engineers = await db.collection<User>('users').find(
      {
        firmId: new ObjectId(firmId),
        role: 'engineer'
      },
      { projection: { password: 0 } }
    ).toArray();
    return engineers;
}

/**
 * Creates a new engineer for a given firm.
 * @param {Partial<User>} engineerData - The data for the new engineer.
 * @param {string} firmId - The ID of the firm.
 * @returns {Promise<Omit<User, 'password'>>} The newly created engineer user.
 */
export async function createEngineer(engineerData: Partial<User>, firmId: string): Promise<Omit<User, 'password'>> {
    const { db } = await connectToDatabase();

    if (!engineerData.name || !engineerData.email || !engineerData.password || !engineerData.address) {
        throw new Error("Engineer name, email, password, and address are required.");
    }

    const existingUser = await db.collection('users').findOne({ email: engineerData.email });
    if (existingUser) {
        throw new Error("A user with this email already exists.");
    }

    const hashedPassword = await bcrypt.hash(engineerData.password, 10);

    const newEngineer: Omit<User, '_id'> = {
      name: engineerData.name,
      email: engineerData.email,
      password: hashedPassword,
      phone: engineerData.phone || '',
      role: 'engineer',
      status: 'active',
      firmId: new ObjectId(firmId),
      address: engineerData.address, // Mandatory for engineers
      createdAt: new Date(),
    };

    const result = await withLimitSlot(firmId, 'engineers', 1, () => db.collection('users').insertOne(newEngineer as any));

    const { password, ...createdEngineer } = {
        _id: result.insertedId,
        ...newEngineer,
    };

    return createdEngineer;
}

export async function updateEngineerStatus(engineerId: string, firmId: string, status: 'active' | 'inactive'): Promise<boolean> {
    const { db } = await connectToDatabase();
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(engineerId), firmId: new ObjectId(firmId), role: "engineer" },
        { $set: { status } }
    );
     if (result.matchedCount === 0) {
        throw new Error("Engineer not found or access denied.");
    }
    return result.modifiedCount > 0;
}