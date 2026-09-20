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
    metadata?: Record<string, any>;
}

export interface OnSiteClosureDetails {
    faultyParts?: string;
    replacedParts?: string;
    serviceCharge?: number;
    holdReason?: string;
    closureOtpUsed?: string;
    faultyPartsList?: string[];
    replacedPartsList?: string[];
    resolutionSummary?: string;
    visitOutcome?: 'resolved_on_site' | 'escalated_to_rma';
    followUpRequired?: boolean;
    followUpNotes?: string;
}

export interface OnSiteAssignmentDetails {
    assignedAt?: Date;
    assignedByUserId?: ObjectId;
    expectedVisitAt?: Date | null;
    assignmentNotes?: string;
    engineerName?: string;
    engineerPhone?: string;
    engineerArea?: string;
    engineerPincode?: string;
}

export interface OnSiteEscalationDetails {
    escalationCode: string;
    reason: string;
    notes?: string;
    escalatedAt: Date;
    escalatedByUserId: ObjectId;
}

export type OnSitePhotoKind = 'serial' | 'product' | 'issue' | 'other';

export interface OnSitePhoto {
    kind: OnSitePhotoKind;
    url: string;
    uploadedAt: Date;
}

/** What the engineer recorded on arrival, before starting work. */
export interface OnSiteVisit {
    checkedInAt: Date;
    checkedInByUserId: ObjectId;
    photos: OnSitePhoto[];
    notes?: string;
}

export interface OnSiteRequest {
    _id: ObjectId;
    firmId: ObjectId;
    ticketId: string;
    
    customerDetails: {
        name: string;
        phone: string;
        alternatePhone?: string;
        address: string;
        pincode?: string;
    };

    productDetails: {
        name: string;
        model?: string;
        serialNumber?: string;
        problemDescription: string;
    };

    billingDetails?: {
        billerName?: string;
        billingDate?: Date | null;
    };

    assignedEngineerId: ObjectId | null;
    assignmentDetails?: OnSiteAssignmentDetails | null;
    
    status: OnSiteStatus;
    
    closureDetails: OnSiteClosureDetails;
    
    pendingOtp?: {
        code: string;
        expiry: Date;
        generatedAt?: Date;
        generatedByUserId?: ObjectId;
        resendCount?: number;
        attempts?: number;
        lastAttemptAt?: Date;
    } | null;

    logs: OnSiteLog[];

    /** Set when the engineer checks in at the customer's site. */
    visit?: OnSiteVisit | null;
    
    fsrUrl?: string | null;
    escalatedToRma?: string | null;
    escalationDetails?: OnSiteEscalationDetails | null;

    createdAt: Date;
    updatedAt: Date;
    createdByUserId: ObjectId;
}
