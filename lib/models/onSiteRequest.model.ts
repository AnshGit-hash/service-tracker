import { ObjectId } from "mongodb";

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
    updatedByUserId: ObjectId;
    notes?: string;
}

export interface OnSiteClosureDetails {
    faultyParts?: string;
    replacedParts?: string;
    serviceCharge?: number;
    holdReason?: string;
    closureOtpUsed?: string;
}

export interface OnSiteRequest {
    _id: ObjectId;
    firmId: ObjectId;
    ticketId: string;
    
    customerDetails: {
        name: string;
        phone: string;
        address: string;
    };

    productDetails: {
        name: string;
        model?: string;
        problemDescription: string;
    };

    assignedEngineerId: ObjectId | null;
    
    status: OnSiteStatus;
    
    closureDetails: OnSiteClosureDetails;
    
    pendingOtp?: {
        code: string;
        expiry: Date;
    } | null;

    logs: OnSiteLog[];
    
    fsrUrl?: string | null;
    escalatedToRma?: string | null;

    createdAt: Date;
    updatedAt: Date;
    createdByUserId: ObjectId;
}