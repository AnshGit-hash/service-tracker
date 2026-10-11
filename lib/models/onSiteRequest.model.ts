import { ObjectId } from "mongodb";
import type { WarrantyDecision, WarrantyExclusion, WarrantyReason } from "@/lib/utils/on-site-warranty";
import type { OnSiteIssueCategory, OnSitePriority, OnSiteServiceType, OnSiteSiteDetails } from "@/lib/utils/on-site-ticket";

export type OnSiteStatus = 
    | 'open' 
    | 'assigned' 
    | 'engineer_en_route' 
    | 'work_in_progress' 
    | 'on_hold' 
    | 'awaiting_part'
    | 'doa'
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
    /** `escalated_to_rma` only appears on tickets from before escalation was removed. */
    visitOutcome?: 'resolved_on_site' | 'doa_replaced' | 'escalated_to_rma';
    followUpRequired?: boolean;
    followUpNotes?: string;
    /** What the engineer found damaged (also flattened into faultyParts / faultyPartsList). */
    damagedItems?: { name: string; note?: string }[];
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

/** Kept so tickets escalated before that option was removed still show their history. */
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

/** The engineer's warranty check, plus the firm's override if it disagrees. */
export interface OnSiteWarranty {
    /** Worked out by the server from the answers below, never taken from the client. */
    decision: WarrantyDecision;
    reasons: WarrantyReason[];
    saleDate: Date | null;
    warrantyMonths: number | null;
    expiresOn: Date | null;
    exclusions: WarrantyExclusion[];
    noInvoice: boolean;
    invoiceUrl?: string | null;
    evidencePhotos: string[];
    notes?: string;
    assessedByUserId: ObjectId;
    assessedAt: Date;
    override?: {
        decision: WarrantyDecision;
        reason: string;
        byUserId: ObjectId;
        at: Date;
    } | null;
}

export type PartRequestStatus = 'requested' | 'quoted' | 'sent' | 'received' | 'cancelled';

export interface PartRequestItem {
    name: string;
    quantity: number;
    notes?: string;
}

/** Parts the on-site service center handed over from its own stock for this request. */
export interface PartIssuedFromStock {
    branchId: ObjectId;
    items: { partId: ObjectId; name: string; quantity: number }[];
    issuedAt: Date;
    issuedByUserId: ObjectId;
    /** Set when the parts came back to good stock because the request was cancelled before the engineer received them. */
    restockedAt?: Date;
}

/** The faulty parts that came back into the center's faulty stock when the job was closed. */
export interface PartFaultyCollected {
    items: { partId: ObjectId; name: string; quantity: number }[];
    collectedAt: Date;
    collectedByUserId: ObjectId;
}

/** A part the engineer needs. One is active at a time; the ticket waits ("awaiting_part") until it is received. */
export interface PartRequest {
    _id: ObjectId;
    status: PartRequestStatus;
    items: PartRequestItem[];
    notes?: string;
    photos: string[];
    requestedByUserId: ObjectId;
    requestedAt: Date;
    /** Set by the firm: what the part costs and what to collect from the customer. */
    quote?: {
        partsCost: number;
        serviceCharge: number;
        /** What the engineer collects. Computed from the warranty unless the firm typed a different amount. */
        collectFromCustomer: number;
        /** True when the firm typed the amount, so a warranty override doesn't recalculate it. */
        manualAmount: boolean;
        warrantyDecision: WarrantyDecision;
        notes?: string;
        quotedByUserId: ObjectId;
        quotedAt: Date;
    } | null;
    sentAt?: Date;
    sentByUserId?: ObjectId;
    expectedAt?: Date | null;
    sentNotes?: string;
    receivedAt?: Date;
    receivedByUserId?: ObjectId;
    cancelledAt?: Date;
    cancelledByUserId?: ObjectId;
    cancelReason?: string;
    /** Set when the on-site service center issued the parts from its own stock. */
    issuedFromStock?: PartIssuedFromStock | null;
    /** Set at closure for parts issued from a center's stock. */
    faultyCollected?: PartFaultyCollected | null;
}

export type DoaStatus = 'requested' | 'approved' | 'rejected' | 'cancelled' | 'delivered';

/** The unit the office is handing over in place of the dead one. */
export interface DoaReplacementUnit {
    /** Set when it is a unit from stock; absent for a unit entered by hand. */
    stockItemId?: ObjectId | null;
    /** Where `stockItemId` lives: the firm's replacement stock, or an on-site service center's own units. */
    stockSource?: 'firm' | 'branch';
    /** The on-site service center whose unit this is (when `stockSource` is 'branch'). */
    branchId?: ObjectId | null;
    serialNumber: string;
    productName: string;
    modelNo?: string;
    companyName?: string;
    notes?: string;
    approvedByUserId: ObjectId;
    approvedAt: Date;
}

/**
 * "Dead on arrival": the engineer found the product beyond repair and asks for a
 * new unit. One is active at a time; the ticket sits in "doa" until the new unit
 * is handed over (which closes the job) or the request is rejected / cancelled.
 */
export interface DoaRequest {
    _id: ObjectId;
    status: DoaStatus;
    reason: string;
    notes?: string;
    photos: string[];
    /** The serial of the dead unit at the customer's, as the engineer confirmed it. */
    faultySerialNumber: string;
    productName: string;
    modelNo?: string;
    requestedByUserId: ObjectId;
    requestedAt: Date;
    replacement?: DoaReplacementUnit | null;
    rejectedAt?: Date;
    rejectedByUserId?: ObjectId;
    rejectReason?: string;
    cancelledAt?: Date;
    cancelledByUserId?: ObjectId;
    cancelReason?: string;
    deliveredAt?: Date;
    deliveredByUserId?: ObjectId;
    /** Whether the dead unit was added to replacement stock (as "unrepaired") so it can be sent back for repair. */
    faultyUnitStocked?: boolean;
    /** Whether the dead unit went into the on-site service center's faulty stock. */
    faultyUnitStockedAtBranch?: boolean;
}

/**
 * A replaced unit keeps the warranty of the one it replaced: when the ticket's
 * serial was issued as a replacement to this same customer, the purchase date
 * is the original product's, never a fresh sale date.
 */
export interface WarrantyCarryOver {
    originalPurchaseDate: Date;
    /** The serial of the earliest unit in the chain, and the one this unit directly replaced. */
    originalSerialNumber?: string;
    replacedSerialNumber?: string;
    /** When the current unit was issued, and under which RMA / on-site ticket. */
    issuedAt: Date;
    reference: string;
    /** Where the original purchase date was recorded. */
    originalReference?: string;
}

/**
 * Who actually did the job, frozen when the ticket is closed so reports stay right
 * after an engineer is removed or a center is renamed.
 */
export interface OnSiteFulfilledBy {
    branchId: ObjectId | null;
    branchName: string | null;
    engineerId: ObjectId | null;
    engineerName: string | null;
    engineerPhone?: string | null;
    closedAt: Date;
}

/** What the job cost the customer, worked out by the server when the job is closed. */
export interface OnSiteBillingRecord {
    source: 'parts_quote' | 'service_charge' | 'none';
    warranty: WarrantyDecision | null;
    partsCost: number;
    serviceCharge: number;
    amountDue: number;
    parts: { name: string; quantity: number }[];
}

/** How the customer paid, as recorded by whoever collected it. */
export interface OnSitePayment {
    mode: 'cash' | 'online';
    amountDue: number;
    amountCollected: number;
    balance: number;
    reference?: string;
    screenshotUrl?: string;
    notes?: string;
    collectedByUserId: ObjectId;
    collectedAt: Date;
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

    /** `billingDate` is the day the customer bought the product; it starts the engineer's warranty check. */
    billingDetails?: {
        billerName?: string;
        billingDate?: Date | null;
        /** Where `billingDate` came from when serial anchoring is on or shadowing (see serialAnchor.service). */
        purchaseDateSource?: "first_registration" | "anchor" | "inherited" | "dated_later" | "typed";
        anchorKey?: string | null;
        typedPurchaseDate?: Date | null;
        anchorCheck?: { anchorDate: Date | null; typedDate: Date | null } | null;
        /** Warranty length in months, if the office knew it when logging the ticket. */
        warrantyMonths?: number | null;
        /** Photo of the purchase invoice, uploaded when logging the ticket. */
        invoiceUrl?: string;
    };

    /** Kind of visit, how urgent it is and what the issue is about. Tickets logged before these existed have none. */
    serviceType?: OnSiteServiceType;
    priority?: OnSitePriority;
    issueCategory?: OnSiteIssueCategory | "";
    /** Where exactly to go and who to ask for. */
    siteDetails?: OnSiteSiteDetails;

    /**
     * The on-site service center handling the ticket. Null/absent = the firm itself (its own engineers),
     * which is also how every ticket from before centers existed reads.
     */
    branchId?: ObjectId | null;
    branchAssignedAt?: Date | null;
    branchAssignedByUserId?: ObjectId | null;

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

    /** The engineer's warranty check (needed before a part can be requested). */
    warranty?: OnSiteWarranty | null;

    /** Parts the engineer asked for, oldest first. */
    partRequests?: PartRequest[];

    /** DOA (replacement-unit) requests, oldest first. */
    doaRequests?: DoaRequest[];

    /** Set when the ticket's serial is a replacement unit: its warranty counts from the original purchase. */
    warrantyCarryOver?: WarrantyCarryOver | null;

    /** Set when the job is closed: the center and engineer who fulfilled it. */
    fulfilledBy?: OnSiteFulfilledBy | null;

    /** Set when the job is closed. */
    billing?: OnSiteBillingRecord | null;
    payment?: OnSitePayment | null;
    
    fsrUrl?: string | null;
    /** Legacy: set only on tickets escalated before escalation was removed. */
    escalatedToRma?: string | null;
    escalationDetails?: OnSiteEscalationDetails | null;

    createdAt: Date;
    updatedAt: Date;
    createdByUserId: ObjectId;
}
