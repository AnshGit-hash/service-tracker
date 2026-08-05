// lib/models/serviceRequest.model.ts

import { ObjectId } from "mongodb";

// Defines the possible statuses for a service request
export type ServiceStatus =
    | "in_for_service"
    | "gone_for_service"
    | "in_house_repair"
    | "same_day_replacement"
    | "back_from_service"
    | "rejected_for_service"
    | "closed";

// Represents a single physical item within a serviced product group
export interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: Date | null;
    inWarranty: boolean;
    serviceCharge: number;
    status: ServiceStatus; // New status field for each item
    acceptedByServiceCenterId?: ObjectId;
    closedAt?: Date | null;
}

// Represents a group of identical products being serviced
export interface ServicedProduct {
    productId: ObjectId;
    productName: string;
    model: string;
    companyId: ObjectId;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
}

// Represents a single entry in the status update timeline
export interface StatusUpdate {
    _id: ObjectId;
    status: ServiceStatus | 'informationUpdated';
    updatedAt: Date;
    updatedByUserId: ObjectId;
    details: Record<string, any>;
    editedAt?: Date;
    editedByUserId?: ObjectId;
}

// --- NEW ---
// Represents a pending OTP for closing a request
export interface PendingOtp {
    code: string;
    expiry: Date;
    serialNumbers: string[]; // The specific items this OTP is for
}
// --- END NEW ---

/** Customer payment collected against service / courier charges for an RMA */
export type ServicePaymentMode =
    | "cash"
    | "upi"
    | "card"
    | "bank_transfer"
    | "cheque"
    | "other";

export interface ServicePayment {
    _id: ObjectId;
    amount: number;
    paymentMode: ServicePaymentMode;
    paymentReference?: string;
    notes?: string;
    collectedAt: Date;
    collectedByUserId: ObjectId;
}

// Represents the main service request document in the 'serviceRequests' collection
export interface ServiceRequest {
    _id: ObjectId;
    firmId: ObjectId;
    contactId: ObjectId;
    rmaCode: string;
    status: ServiceStatus;
    billReferenceNo: string | null;
    billImageUrl: string | null;
    overallServiceCharge: number;
    rmaSlipUrl: string | null;
    finalChallanUrl: string | null;
    createdByUserId: ObjectId;
    createdAt: Date;
    updatedAt: Date;
    servicedProducts: ServicedProduct[];
    statusUpdates: StatusUpdate[];
    serviceCenterStatusUpdates: StatusUpdate[]; // New field
    pendingOtp?: PendingOtp | null; // <-- ADDED THIS FIELD
    /** Payments collected from the customer for this RMA */
    payments?: ServicePayment[];
}