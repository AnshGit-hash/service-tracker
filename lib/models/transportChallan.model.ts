import { ObjectId } from "mongodb";

export interface TransportChallanItemReceiveDetails {
    action: 'repaired' | 'replaced' | 'returned_unrepaired';
    repairCost?: number;
    newSerialNumber?: string;
    remarks?: string;
    receivedAt: Date;
    receivedByUserId: ObjectId;
}

export interface TransportChallanItem {
    serviceRequestId: ObjectId;
    rmaCode: string;
    serialNumber: string;
    productName: string;
    modelNo: string;
    problemDescription: string;
    quantity: number;

    // --- STATUS FIELDS ---
    received?: boolean;
    receiveDetails?: TransportChallanItemReceiveDetails; // Stores the record of what came back
}

export interface TransportChallan {
    _id: ObjectId;
    firmId: ObjectId;
    challanNumber: string;
    serviceCenterId: ObjectId;
    serviceCenterName: string;
    items: TransportChallanItem[];
    notes?: string;
    status: 'open' | 'sent' | 'closed' | 'partially_received' | 'fully_received'; // Added received statuses
    pdfUrl?: string;
    createdAt: Date;
    createdByUserId: ObjectId;
    updatedAt: Date;
}