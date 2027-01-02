// lib/models/replacementStock.model.ts
import { ObjectId } from "mongodb";

// 'unrepaired' = came back from a service center still faulty; excluded from
// getAvailableReplacementStock/markReplacementStockAsUsed so it can never be
// handed to a customer while still broken. It can be re-sent for another
// repair attempt (see lib/services/repairCycle.service.ts) and will flip to
// 'available' once it comes back genuinely fixed/replaced.
export type ReplacementStockStatus = 'available' | 'used' | 'unrepaired';

// Represents an item in the 'replacementStock' collection
export interface ReplacementStockItem {
    _id: ObjectId;
    firmId: ObjectId;         // Firm that owns this stock item
    productId: ObjectId;      // Reference to the product
    productName: string;      // Denormalized for display
    modelNo: string;          // Denormalized for display
    companyName: string;      // Denormalized for display
    serialNumber: string;     // Unique serial number of the replacement unit
    status: ReplacementStockStatus; // 'available', 'unrepaired', or 'used'
    addedAt: Date;
    addedByUserId: ObjectId;
    serviceRequestId?: ObjectId | null; // ID of the request where it was used
    directStockBillId?: ObjectId | null; // ID of the direct bill where it was sold without RMA
    originalSerialNumber?: string | null; // Serial number of the item it replaced
    /**
     * Where the unit came from before an RMA took it as a replacement: the RMA and serial of the faulty
     * unit it once was. Kept only while the unit is 'used' by an RMA, and put back when that RMA releases it.
     */
    origin?: { serviceRequestId?: ObjectId | null; originalSerialNumber?: string | null } | null;
    usedAt?: Date | null;          // Timestamp when marked as used
    usedByCustomerName?: string | null;
    /** Count of repair-cycle round trips this physical unit has been through. */
    repairCycleCount?: number;
    /** Set while this unit is currently out at a service center (see repairCycle.service.ts). */
    currentChallanId?: ObjectId | null;
    /** On-site ticket this unit was handed to as a DOA replacement. */
    usedInOnSiteRequestId?: ObjectId | null;
    /** On-site ticket whose DOA made this unit faulty stock (status 'unrepaired'). */
    faultyFromOnSiteRequestId?: ObjectId | null;
    /**
     * Set while the unit sits with an on-site service center (status stays 'used' so every "available"
     * query skips it). Cleared when the center sends it back or the transfer is cancelled.
     */
    transferredToBranchId?: ObjectId | null;
    branchTransferId?: ObjectId | null;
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
    usedInOnSite?: string | null; // On-site ticket id (DOA replacement)
    faultyFromOnSite?: string | null; // On-site ticket id whose DOA produced this faulty unit
    /** Name of the on-site service center currently holding this unit. */
    atBranch?: string | null;
    branchTransferNo?: string | null;
    usedInDirectBill?: string | null; // Direct stock bill number
    directStockBillId?: string | null;
    directBillInvoiceUrl?: string | null;
    usedByCustomerName?: string | null;
    repairCycleCount?: number;
    /** True while an outbound repair-cycle is open (item is currently away at a service center). */
    outForRepair?: boolean;
}
