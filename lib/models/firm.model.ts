// lib/models/firm.model.ts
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
    subscriptionStatus: 'active' | 'inactive' | 'trialing' | 'past_due' | 'pending';
    subscriptionExpiryDate?: Date;
    monthlyRequestCount?: number;

    // --- NEW FIELD ---
    enableWhatsApp?: boolean; // True if WhatsApp notifications are enabled
    accessibleTallyCollections?: string[]; // <-- NEW FIELD
}