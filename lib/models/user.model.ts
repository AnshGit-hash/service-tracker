import { ObjectId } from "mongodb";

// Represents a user document in the 'users' collection
export interface User {
    _id: ObjectId;
    name: string;
    email: string;
    phone: string;
    password?: string; // Password is not always present in data sent to client
    role: 'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | 'service-center';
    status: 'active' | 'inactive';
    firmId: ObjectId | null;
    createdAt: Date;
}

// Represents the payload decoded from a JWT
export interface DecodedToken {
    id: string;
    email: string;
    phone: string;
    name: string;
    role: 'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | 'service-center';
    firmId: string | null;
    firmName: string | null;
    iat: number;
    exp: number;
    isGracePeriod?: boolean; // <-- NEW FIELD
    gracePeriodEndDate?: string; // <-- NEW FIELD
}