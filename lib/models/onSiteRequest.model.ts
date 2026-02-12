import { ObjectId } from "mongodb";

// Distinct statuses for the On-Site workflow
export type OnSiteStatus = 
    | 'open' 
    | 'assigned' 
    | 'engineer_en_route' 
    | 'work_in_progress' 
    | 'on_hold' 
    | 'closed'
    | 'cancelled';

export interface OnSiteLog {
    status: OnSiteStatus;
    updatedAt: Date;
    updatedByUserId: ObjectId; // Could be Operator or Engineer
    notes?: string;
}

export interface OnSiteClosureDetails {
    faultyParts?: string;
    replacedParts?: string;
    serviceCharge?: number;
    holdReason?: string; // Stored here if currently on hold
    closureOtpUsed?: string;
}

export interface OnSiteRequest {
    _id: ObjectId;
    firmId: ObjectId;
    ticketId: string; // e.g., OS-2024-0001
    
    // Customer Info (Embedded to keep it simple, or linked to Contact)
    customerDetails: {
        name: string;
        phone: string;
        address: string;
    };

    // Product Info
    productDetails: {
        name: string;
        model?: string;
        problemDescription: string;
    };

    assignedEngineerId: ObjectId | null; // Linked to User (Role: Engineer)
    
    status: OnSiteStatus;
    
    // Closure & Technical Data
    closureDetails: OnSiteClosureDetails;
    
    // Security
    pendingOtp?: {
        code: string;
        expiry: Date;
    } | null;

    logs: OnSiteLog[];
    
    createdAt: Date;
    updatedAt: Date;
    createdByUserId: ObjectId;
}