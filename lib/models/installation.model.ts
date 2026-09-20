import { ObjectId } from "mongodb";

export type InstallationStatus =
    | 'scheduled'
    | 'assigned'
    | 'in_progress'
    | 'completed'
    | 'cancelled';

export interface InstallationEngineerAssignment {
    engineerId: ObjectId;
    engineerName: string;
    engineerPhone?: string;
}

export interface InstalledItem {
    productName: string;
    model?: string;
    serialNumber: string;
    notes?: string;
}

export interface InstallationPayment {
    _id: ObjectId;
    amount: number;
    paymentMode: 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque' | 'other';
    paymentReference?: string;
    notes?: string;
    collectedAt: Date;
    collectedByUserId: ObjectId;
    collectedByName?: string;
}

export interface InstallationLog {
    status: InstallationStatus;
    updatedAt: Date;
    updatedByUserId: ObjectId;
    notes?: string;
    metadata?: Record<string, any>;
}

// 3-year exclusive installation warranty — separate from, and never crossed with,
// a product's own manufacturer/purchase-date warranty tracked on service requests.
export const INSTALLATION_WARRANTY_MONTHS = 36;

export interface Installation {
    _id: ObjectId;
    firmId: ObjectId;
    installationCode: string; // "INS-YYYY-NNNN"

    customerDetails: {
        name: string;
        phone: string;
        alternatePhone?: string;
        address: string;
        pincode?: string;
    };

    assignedEngineers: InstallationEngineerAssignment[]; // max 2, enforced in service layer

    billUrl?: string | null;
    items: InstalledItem[]; // manually entered while staff view the uploaded bill

    installationDate?: Date | null; // warranty clock start, stamped on completion
    warrantyMonths: number; // fixed INSTALLATION_WARRANTY_MONTHS
    totalCharge?: number;
    payments: InstallationPayment[];

    status: InstallationStatus;
    logs: InstallationLog[];
    completionReportUrl?: string | null;

    createdAt: Date;
    updatedAt: Date;
    createdByUserId: ObjectId;
}
