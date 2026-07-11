// lib/models/replacementStock.model.ts
import { ObjectId } from "mongodb";

export type ReplacementStockStatus = 'available' | 'used';

// Represents an item in the 'replacementStock' collection
export interface ReplacementStockItem {
    _id: ObjectId;
    firmId: ObjectId;         // Firm that owns this stock item
    productId: ObjectId;      // Reference to the product
    productName: string;      // Denormalized for display
    modelNo: string;          // Denormalized for display
    companyName: string;      // Denormalized for display
    serialNumber: string;     // Unique serial number of the replacement unit
    status: ReplacementStockStatus; // 'available' or 'used'
    addedAt: Date;
    addedByUserId: ObjectId;
    serviceRequestId?: ObjectId | null; // ID of the request where it was used
    directStockBillId?: ObjectId | null; // ID of the direct bill where it was sold without RMA
    originalSerialNumber?: string | null; // Serial number of the item it replaced
    usedAt?: Date | null;          // Timestamp when marked as used
    usedByCustomerName?: string | null;
}

// Projection type for frontend display (excluding sensitive/internal IDs)
export interface ReplacementStockItemDisplay {
    id: string; // _id as string
    productName: string;
    modelNo: string;
    companyName: string;
    serialNumber: string;
    status: ReplacementStockStatus;
    addedAt: string; // Date as string
    addedBy: string; // User name
    usedAt?: string | null; // Date as string
    usedInRma?: string | null; // RMA code
    usedInDirectBill?: string | null; // Direct stock bill number
    directStockBillId?: string | null;
    directBillInvoiceUrl?: string | null;
    usedByCustomerName?: string | null;
}
