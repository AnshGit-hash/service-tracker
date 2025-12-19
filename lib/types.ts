import { ObjectId } from "mongodb";

// 1. Centralized ServiceStatus Definition
export type ServiceStatus =
    | "in_for_service"
    | "gone_for_service"
    | "in_house_repair"
    | "back_from_service"
    | "on_site_scheduled"
    | "on_site_requires_parts"
    | "on_site_resolved"
    | "same_day_replacement"
    | "rejected_for_service"
    | "closed";

export interface FirmDetails {
  name: string;
  address: string;
  email: string;
  type: string;
  phone: string;
  subscriptionTier?: 'basic' | 'advanced';
  subscriptionExpiryDate?: string;
  monthlyRequestCount?: number;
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
    purchaseDate: string; 
    inWarranty: boolean;
    serviceCharge: number;
    status: ServiceStatus;
    serviceCenterStatus?: string;
}

export interface ServicedProduct {
    productId: string;
    productName: string;
    // We allow both model (from DB) and modelNo (from Dashboard logic) to coexist
    model?: string; 
    modelNo: string; 
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
    serviceCenterId?: string | null;
}

export interface StatusUpdate {
    id: string;
    status: ServiceStatus | 'informationUpdated';
    updatedAt: string;
    updatedBy: string;
    details: Record<string, any>;
    editedAt?: string;
    editedBy?: string;
}

export interface ServiceRequest {
    id: string;
    rmaCode: string;
    
    // New Fields
    serviceType: 'in_store' | 'on_site';
    assignedEmployee?: {
        name: string;
        phone: string;
    };
    digitalApproval?: {
        approvedBy: string;
        otpUsed: string;
        approvedAt: string;
    } | null;
    serviceCenterStatusUpdates?: StatusUpdate[];

    requesterInfo: RequesterInfo;
    servicedProducts: ServicedProduct[];
    status: ServiceStatus;
    statusUpdates: StatusUpdate[];
    
    billImageUrl?: string | null;
    billImage?: string | null; 
    billReferenceNo?: string | null;
    
    createdAt: string; 
    updatedAt: string; 
    createdBy: string;
    overallServiceCharge?: number;
    rmaSlipUrl?: string | null;
    finalChallanUrl?: string | null;
}