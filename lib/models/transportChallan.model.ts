import { ObjectId } from "mongodb";
import { ServiceStatus } from "./serviceRequest.model"; // Import ServiceStatus to be type-safe

export interface TransportChallanItemReceiveDetails {
    action: 'repaired' | 'replaced' | 'returned_unrepaired';
    repairCost?: number;
    newSerialNumber?: string;
    remarks?: string;
    receivedAt: Date;
    receivedByUserId: ObjectId;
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

    // --- NEW FIELD ADDED HERE ---
    startingStatus?: ServiceStatus; 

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
    status: 'open' | 'sent' | 'closed' | 'partially_received' | 'fully_received'; // Added received statuses
    pdfUrl?: string;
    createdAt: Date;
    createdByUserId: ObjectId;
    updatedAt: Date;
}
