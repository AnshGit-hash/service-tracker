import { ObjectId } from "mongodb";
import { ServiceStatus } from "./serviceRequest.model"; // Import ServiceStatus to be type-safe

export type TransportDispatchMode = "courier" | "hand_carry";

export interface TransportChallanDispatchDetails {
    mode: TransportDispatchMode;
    courierName?: string;
    docketNumber?: string;
    personName?: string;
    totalCourierCharge: number;
    sentAt: Date;
    sentByUserId: ObjectId;
}

export interface TransportChallanItemReceiveDetails {
    action: "repaired" | "replaced" | "returned_unrepaired";
    repairCost?: number;
    newSerialNumber?: string;
    remarks?: string;
    receivedAt: Date;
    receivedByUserId: ObjectId;
    // Batch receive logistics (shared across items received together)
    receiveMode?: TransportDispatchMode;
    courierName?: string;
    docketNumber?: string;
    personName?: string;
    inboundCourierCharge?: number;
    batchTotalCourierCharge?: number;
    batchItemCount?: number;
    /**
     * Set when the receive put the unit into replacement stock (an RMA unit that was already replaced or closed):
     * the stock record it wrote, whether it created that record, and the record as it was before. A reversal acts
     * only on this record.
     */
    stockRecordId?: ObjectId;
    stockRecordCreated?: boolean;
    stockRecordBefore?: { status: string; serialNumber: string; repairCycleCount: number } | null;
}

export interface TransportChallanItemReceiveReversal {
    reversedAt: Date;
    reversedByUserId: ObjectId;
    reason?: string;
    previousReceiveDetails: TransportChallanItemReceiveDetails;
}

export interface TransportChallanItem {
    // Exactly one of (serviceRequestId) or (replacementStockId) identifies what
    // this line item is. RMA-linked items carry serviceRequestId/rmaCode;
    // standalone replacement-stock items being re-sent for repair carry
    // replacementStockId instead — see lib/models/repairCycle.model.ts.
    serviceRequestId?: ObjectId;
    rmaCode?: string;
    replacementStockId?: ObjectId;

    // The RMA line item's product — part of the repair-cycle subject identity
    // alongside serviceRequestId+serialNumber, because a serial number isn't
    // guaranteed unique within one RMA (some firms log a placeholder like
    // "000" for every item that has no visible serial). Without productId,
    // two different products sharing that placeholder would collide onto the
    // same subject. Derived server-side from the service request, not trusted
    // from the client. Not set for replacement-stock-sourced items (their
    // replacementStockId is already a unique identity).
    productId?: ObjectId;

    serialNumber: string;
    productName: string;
    modelNo: string;
    problemDescription: string;
    quantity: number;
    customerName?: string;
    companyName?: string;

    // --- NEW FIELD ADDED HERE ---
    startingStatus?: ServiceStatus;

    // Which repair cycle (see lib/services/repairCycle.service.ts) this line
    // item corresponds to for its subject (serviceRequestId+serialNumber, or
    // replacementStockId). Assigned when the item is added to the challan.
    cycleNumber?: number;

    // Allocated share of challan outbound courier charge (if any)
    allocatedOutboundCourierCharge?: number;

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
    status: "open" | "sent" | "closed" | "partially_received" | "fully_received"; // Added received statuses
    dispatchDetails?: TransportChallanDispatchDetails;
    pdfUrl?: string;
    createdAt: Date;
    createdByUserId: ObjectId;
    /** Display name of the user who created/generated the challan (printed as signatory) */
    createdByName?: string;
    updatedAt: Date;
}
