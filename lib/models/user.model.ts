import { ObjectId } from "mongodb";

// Represents a user document in the 'users' collection
export interface User {
    _id: ObjectId;
    name: string;
    email: string;
    phone: string;
    password?: string; // Password is not always present in data sent to client
    // Added 'engineer' role
    role: 'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | 'service-center' | 'engineer';
    status: 'active' | 'inactive';
    firmId: ObjectId | null;
    createdAt: Date;
    // Added address field (Mandatory for engineers)
    address?: string;
    area?: string;
    pincode?: string;
    // Per-employee module access, set by firm admin. Undefined = legacy full access
    // (existing accounts keep working exactly as before this field existed). For
    // 'engineer' role, the only meaningful key today is 'on-site-create'.
    permissions?: string[];
}

// Represents the payload decoded from a JWT
export interface DecodedToken {
    id: string;
    email: string;
    phone: string;
    name: string;
    // Added 'engineer' role
    role: 'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | 'service-center' | 'engineer';
    firmId: string | null;
    firmName: string | null;
    iat: number;
    exp: number;
    isGracePeriod?: boolean;
    gracePeriodEndDate?: string;
    masterOverride?: boolean;
    permissions?: string[];
    impersonatedBy?: {
        id: string;
        name: string;
        email?: string | null;
        phone?: string | null;
    } | null;
}
