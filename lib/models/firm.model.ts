import { ObjectId } from "mongodb";

// Represents a firm document in the 'firms' collection
export interface Firm {
    _id: ObjectId;
    name: string;
    address: string;
    phone: string;
    email: string;
    website: string;
    type: 'distributor' | 'service-center'; // Example types
    adminId: ObjectId;
    createdAt: Date;
    
    // --- FIELDS FOR SUBSCRIPTION MODEL ---
    subscriptionTier: 'basic' | 'advanced';
    subscriptionStatus: 'active' | 'inactive' | 'trialing' | 'past_due';
    // You can add more fields like subscriptionEndDate, stripeCustomerId, etc.
}
