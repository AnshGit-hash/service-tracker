import { ObjectId } from "mongodb";

// Represents a user document in the 'users' collection
export interface User {
    _id: ObjectId;
    name: string;
    email: string;
    phone: string;
    password?: string; // Password is not always present in data sent to client
    // Added 'engineer' role
    role: 'masterAdmin' | 'owner' | 'firmAdmin' | 'employee' | 'customer' | 'service-center' | 'engineer' | 'branchManager';
    /** 'pending': self-registered firm / service-center admin awaiting master-admin approval. 'rejected': that request was declined. */
    status: 'active' | 'inactive' | 'pending' | 'rejected';
    firmId: ObjectId | null;
    // The on-site service center (branch) an engineer works for, or a branch manager runs.
    // Absent/null = the firm's own staff. See lib/models/onSiteBranch.model.ts.
    branchId?: ObjectId | null;
    createdAt: Date;
    // Added address field (Mandatory for engineers)
    address?: string;
    area?: string;
    pincode?: string;
    // Per-employee module access, set by firm admin. Undefined = legacy full access
    // (existing accounts keep working exactly as before this field existed). For
    // 'engineer' role, the only meaningful key today is 'on-site-create'.
    permissions?: string[];
    /** Single-firm: the owner or firm admin must set a new password at the next sign-in (enforced at login, T-174). */
    mustChangePassword?: boolean;
}

// Represents the payload decoded from a JWT
export interface DecodedToken {
    id: string;
    email: string;
    phone: string;
    name: string;
    // Added 'engineer' role
    role: 'masterAdmin' | 'owner' | 'firmAdmin' | 'employee' | 'customer' | 'service-center' | 'engineer' | 'branchManager';
    firmId: string | null;
    firmName: string | null;
    /** On-site service center of an engineer / branch manager (re-read from the database on every API call). */
    branchId?: string | null;
    branchName?: string | null;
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
