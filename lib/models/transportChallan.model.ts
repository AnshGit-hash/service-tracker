import { ObjectId } from "mongodb";

export interface TransportChallanItem {
    serviceRequestId: ObjectId;
    rmaCode: string;
    serialNumber: string;
    productName: string;
    modelNo: string;
    problemDescription: string;
    quantity: number;
    // --- NEW FIELDS ---
    received?: boolean;
    receivedAt?: Date;
}

export interface TransportChallan {
    _id: ObjectId;
    firmId: ObjectId;
    challanNumber: string;
    serviceCenterId: ObjectId;
    serviceCenterName: string;
    items: TransportChallanItem[];
    notes?: string;
    status: 'open' | 'sent' | 'closed';
    pdfUrl?: string;
    createdAt: Date;
    createdByUserId: ObjectId;
    updatedAt: Date;
}