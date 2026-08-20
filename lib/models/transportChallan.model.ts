import { ObjectId } from "mongodb";
import { ServiceStatus } from "./serviceRequest.model"; // Import ServiceStatus to be type-safe

export type TransportDispatchMode = "courier" | "hand_carry";

export interface TransportChallanDispatchDetails {
    mode: TransportDispatchMode;
    courierName?: string;
    docketNumber?: string;
    personName?: string;
    totalCourierCharge: number;
    sentAt: Date;
    sentByUserId: ObjectId;
}

export interface TransportChallanItemReceiveDetails {
    action: "repaired" | "replaced" | "returned_unrepaired";
    repairCost?: number;
    newSerialNumber?: string;
    remarks?: string;
    receivedAt: Date;
    receivedByUserId: ObjectId;
    // Batch receive logistics (shared across items received together)
    receiveMode?: TransportDispatchMode;
    courierName?: string;
    docketNumber?: string;
    personName?: string;
    inboundCourierCharge?: number;
    batchTotalCourierCharge?: number;
    batchItemCount?: number;
}

export interface TransportChallanItemReceiveReversal {
    reversedAt: Date;
    reversedByUserId: ObjectId;
    reason?: string;
    previousReceiveDetails: TransportChallanItemReceiveDetails;
}

export interface TransportChallanItem {
    serviceRequestId: ObjectId;
    rmaCode: string;
    serialNumber: string;
    productName: string;
    modelNo: string;
    problemDescription: string;
    quantity: number;
    customerName?: string;

    // --- NEW FIELD ADDED HERE ---
    startingStatus?: ServiceStatus;

    // Allocated share of challan outbound courier charge (if any)
    allocatedOutboundCourierCharge?: number;

    // --- STATUS FIELDS ---
    received?: boolean;
    receiveDetails?: TransportChallanItemReceiveDetails; // Stores the record of what came back
    receiveReversalHistory?: TransportChallanItemReceiveReversal[];
}

export interface TransportChallan {
    _id: ObjectId;
    firmId: ObjectId;
    challanNumber: string;
    serviceCenterId: ObjectId;
    serviceCenterName: string;
    items: TransportChallanItem[];
    notes?: string;
    weight?: string;
    status: "open" | "sent" | "closed" | "partially_received" | "fully_received"; // Added received statuses
    dispatchDetails?: TransportChallanDispatchDetails;
    pdfUrl?: string;
    createdAt: Date;
    createdByUserId: ObjectId;
    /** Display name of the user who created/generated the challan (printed as signatory) */
    createdByName?: string;
    updatedAt: Date;
}
