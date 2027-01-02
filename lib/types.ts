import { ObjectId } from "mongodb";

// 1. Centralized ServiceStatus Definition
export type ServiceStatus =
    | "in_for_service"
    | "gone_for_service"
    | "in_house_repair"
    | "back_from_service"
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
    /** Ticked at intake, in Edit RMA, or when the engineer finds it: charges may apply even in warranty. */
    waterDamage?: boolean;
    physicalDamage?: boolean;
    status: ServiceStatus;
    serviceCenterStatus?: string;
    closedAt?: Date | null;
    /** Set by the server when the unit is on a transport challan that has not been received back yet. */
    onChallan?: { challanNumber: string; challanId?: string; sent: boolean };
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
    serviceType: 'in_store';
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