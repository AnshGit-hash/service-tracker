import { ObjectId } from "mongodb";
import { ServiceStatus } from "./models/serviceRequest.model";

// This file defines the data structures as they are used on the FRONTEND.
// These types often represent the data AFTER it has been processed by API aggregation pipelines.

export interface FirmDetails {
  name: string;
  address: string;
  email: string;
  type: string;
  phone: string;
}

export interface RequesterInfo {
    _id: string;
    name?: string;
    phone?: string;
    address?: string;
    email?: string;
    type: 'customer' | 'dealer';
}

export interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string; // Comes as a string to the client
    inWarranty: boolean;
    serviceCharge: number;
    status: ServiceStatus;
}

export interface ServicedProduct {
    productId: string;
    productName: string;
    model: string;
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
    serviceCenterId?: string | null;
}

export interface StatusUpdate {
    id: string;
    status: ServiceStatus | 'informationUpdated';
    updatedAt: string; // Comes as a string to the client
    updatedBy: string;
    details: Record<string, any>;
    editedAt?: string;
    editedBy?: string;
}

export interface ServiceRequest {
    id: string;
    rmaCode: string;
    requesterInfo: RequesterInfo;
    servicedProducts: ServicedProduct[];
    status: ServiceStatus;
    statusUpdates: StatusUpdate[];
    billImageUrl?: string | null;
    billReferenceNo?: string | null;
    createdAt: string; // Comes as a string to the client
    updatedAt: string; // Comes as a string to the client
    createdBy: string;
    overallServiceCharge?: number;
    rmaSlipUrl?: string | null;
    finalChallanUrl?: string | null;
}