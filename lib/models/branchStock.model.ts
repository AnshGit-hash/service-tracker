import { ObjectId } from "mongodb";

/**
 * Stock held by an on-site service center. Kept apart from the firm's `replacementStock` on
 * purpose: RMA, transport challans, repair cycles and direct bills all read that collection and
 * must never see a unit that sits on a center's shelf.
 *
 *   branchParts           quantity-based spare parts (good / faulty counts per part)
 *   branchUnits           serial-based whole units, used as DOA replacements
 *   branchStockMovements  an audit trail of every change to either
 *   branchTransfers       stock sent firm -> center and faulty / surplus stock sent center -> firm
 */

/** A spare part the center stocks, e.g. "Power supply 12V". Unique per center by `nameKey`. */
export interface BranchPart {
    _id: ObjectId;
    firmId: ObjectId;
    branchId: ObjectId;
    name: string;
    /** Lower-cased, whitespace-collapsed name; what "same part" means. */
    nameKey: string;
    sku?: string;
    goodQty: number;
    faultyQty: number;
    /** Show a low-stock warning when goodQty drops to or below this. */
    lowStockAt?: number | null;
    createdAt: Date;
    updatedAt: Date;
}

/**
 *   available - on the shelf, can be promised to a DOA
 *   used      - handed to a customer as a DOA replacement
 *   faulty    - a dead unit taken back from a DOA, waiting to be sent to the firm
 *   returned  - sent back to the firm on a transfer (kept for history)
 */
export type BranchUnitStatus = 'available' | 'used' | 'faulty' | 'returned';

/** A whole unit with a serial number held by the center. */
export interface BranchUnit {
    _id: ObjectId;
    firmId: ObjectId;
    branchId: ObjectId;
    productId?: ObjectId | null;
    productName: string;
    modelNo?: string;
    companyName?: string;
    serialNumber: string;
    status: BranchUnitStatus;
    /** The firm replacementStock record this unit came from (transferred to the center), if any. */
    firmStockItemId?: ObjectId | null;
    /** Transfer that brought it in / took it out. */
    inboundTransferId?: ObjectId | null;
    outboundTransferId?: ObjectId | null;
    usedInOnSiteRequestId?: ObjectId | null;
    usedByCustomerName?: string | null;
    usedAt?: Date | null;
    faultyFromOnSiteRequestId?: ObjectId | null;
    addedAt: Date;
    addedByUserId: ObjectId;
    updatedAt: Date;
}

export type BranchMovementType =
    | 'received_from_firm'
    | 'added'
    | 'adjusted'
    | 'issued'
    | 'restocked'
    | 'faulty_collected'
    | 'returned_to_firm'
    | 'transfer_cancelled'
    | 'unit_reserved'
    | 'unit_released'
    | 'unit_faulty';

export interface BranchStockMovement {
    _id: ObjectId;
    firmId: ObjectId;
    branchId: ObjectId;
    kind: 'part' | 'unit';
    /** BranchPart / BranchUnit id. */
    refId: ObjectId;
    name: string;
    serialNumber?: string;
    type: BranchMovementType;
    /** Change in good / faulty quantity (units use +-1 on the matching side). */
    goodDelta: number;
    faultyDelta: number;
    onSiteRequestId?: ObjectId | null;
    ticketId?: string | null;
    transferId?: ObjectId | null;
    note?: string;
    byUserId: ObjectId;
    byName: string;
    createdAt: Date;
}

export type BranchTransferDirection = 'to_branch' | 'to_firm';
export type BranchTransferStatus = 'in_transit' | 'received' | 'cancelled';

export interface BranchTransferItem {
    kind: 'part' | 'unit';
    name: string;
    /** Parts. */
    quantity?: number;
    condition: 'good' | 'faulty';
    /** Parts: the center's BranchPart (set for to_firm; for to_branch it is resolved on receipt). */
    partId?: ObjectId | null;
    /** Units. */
    serialNumber?: string;
    productId?: ObjectId | null;
    modelNo?: string;
    companyName?: string;
    /** to_branch units: the firm's replacementStock record. to_firm units: the center's BranchUnit. */
    unitId?: ObjectId | null;
    /** Set on receipt at the firm when a faulty unit could not be put into replacement stock. */
    notStocked?: boolean;
}

/** One shipment of stock between the firm and a center (the "challan" for on-site stock). */
export interface BranchTransfer {
    _id: ObjectId;
    firmId: ObjectId;
    branchId: ObjectId;
    direction: BranchTransferDirection;
    /** BT-<year>-<serial>, unique per firm. */
    transferNo: string;
    status: BranchTransferStatus;
    items: BranchTransferItem[];
    note?: string;
    /** Courier / vehicle details. */
    carrier?: string;
    trackingNo?: string;
    createdByUserId: ObjectId;
    createdByName: string;
    createdAt: Date;
    updatedAt: Date;
    receivedAt?: Date;
    receivedByUserId?: ObjectId;
    receivedByName?: string;
    receiveNote?: string;
    cancelledAt?: Date;
    cancelledByUserId?: ObjectId;
    cancelReason?: string;
}
