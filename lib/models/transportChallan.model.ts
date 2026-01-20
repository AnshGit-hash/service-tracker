import { ObjectId } from "mongodb";

export interface TransportChallanItem {
    serviceRequestId: ObjectId;
    rmaCode: string;
    serialNumber: string;
    productName: string;
    modelNo: string;
    problemDescription: string;
    quantity: number;
}

export interface TransportChallan {
    _id: ObjectId;
    firmId: ObjectId;
    challanNumber: string; // e.g., TC-2024-0001
    serviceCenterId: ObjectId; // Links to a Contact with type 'service_center'
    serviceCenterName: string; // Snapshot for history
    items: TransportChallanItem[];
    notes?: string;
    createdAt: Date;
    createdByUserId: ObjectId;
    updatedAt: Date;
}