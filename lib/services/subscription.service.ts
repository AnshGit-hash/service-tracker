import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { Firm } from "@/lib/models/firm.model";

/**
 * Retrieves the subscription tier for a given firm.
 * @param firmId - The ID of the firm.
 * @returns The subscription tier ('basic' or 'advanced') or null if not found.
 */
export async function getSubscriptionTier(firmId: string): Promise<'basic' | 'advanced' | null> {
    const { db } = await connectToDatabase();
    const firm = await db.collection<Firm>('firms').findOne({ _id: new ObjectId(firmId) });
    return firm?.subscriptionTier || 'basic'; // Default to 'basic' if not set
}

/**
 * Checks if a firm can add another resource (e.g., employee, product) based on their subscription.
 * @param firmId - The ID of the firm.
 * @param resourceType - The type of resource ('employee', 'product', etc.).
 * @returns True if the firm can add the resource, false otherwise.
 */
export async function canAddResource(firmId: string, resourceType: 'employee' | 'product'): Promise<boolean> {
    const tier = await getSubscriptionTier(firmId);
    if (tier === 'advanced') {
        return true; // Advanced tier has no limits
    }
    
    // Logic for 'basic' tier limits
    const { db } = await connectToDatabase();
    if (resourceType === 'employee') {
        const employeeCount = await db.collection('users').countDocuments({ firmId: new ObjectId(firmId), role: 'employee' });
        return employeeCount < 5; // Basic plan limit of 5 employees
    }
    if (resourceType === 'product') {
        const productCount = await db.collection('products').countDocuments({ firmId: new ObjectId(firmId) });
        return productCount < 50; // Basic plan limit of 50 products
    }

    return false;
}
