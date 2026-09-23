import { ObjectId } from "mongodb";
import { TransportDispatchMode } from "./transportChallan.model";

export type RepairCycleAction = "repaired" | "replaced" | "returned_unrepaired";
export type RepairCycleStatus = "in_transit" | "received";

/**
 * One physical round trip (out to a service center, back) for a single unit.
 *
 * Subject identity is one of two kinds, never both:
 * - `serviceRequestId` + `originalSerialNumber` + `productId`: the unit is
 *   still a live line item on an RMA (its serial on the RMA never changes
 *   even if the company eventually sends back a different physical unit).
 *   `productId` is part of the identity, not just `serialNumber`, because a
 *   serial number isn't guaranteed unique within one RMA — some firms log a
 *   placeholder (e.g. "000") for every item with no visible serial, and
 *   without productId two different products sharing that placeholder would
 *   collide onto the same subject.
 * - `replacementStockId`: the unit is a standalone replacement-stock item
 *   (either added directly, or born from an earlier RMA cycle that diverted
 *   into stock). Its own `_id` is the stable identity — a `replaced` outcome
 *   just updates its serial number in place rather than starting a new
 *   subject, since it's already decoupled from any particular RMA.
 *
 * `cycleNumber` is 1-based and increases per subject. The unique index on
 * (subject, cycleNumber) is what actually prevents duplicates — nothing here
 * relies on timestamp ordering or cross-collection scans.
 */
export interface RepairCycle {
    _id: ObjectId;
    firmId: ObjectId;

    serviceRequestId?: ObjectId | null;
    originalSerialNumber?: string | null;
    productId?: ObjectId | null;
    rmaCode?: string | null;

    replacementStockId?: ObjectId | null;

    cycleNumber: number;
    status: RepairCycleStatus;

    // A challan carries both directions for one round trip in this app — it's
    // created for the outbound shipment, then the same doc's item gets
    // `received: true` when the unit comes back. So one challan == one cycle.
    challanId: ObjectId;
    challanNumber: string;
    dispatchedAt: Date;
    dispatchedByUserId: ObjectId;

    receivedAt?: Date | null;
    receivedByUserId?: ObjectId | null;
    action?: RepairCycleAction | null;
    resultingSerialNumber?: string | null;
    repairCost?: number | null;
    remarks?: string | null;
    receiveMode?: TransportDispatchMode | null;
    courierName?: string | null;
    docketNumber?: string | null;
    personName?: string | null;
    inboundCourierCharge?: number | null;

    /**
     * Snapshot of the replacement-stock doc immediately before this cycle's
     * receive was applied — only set for `replacementStockId` subjects.
     * Lets a reversal restore the doc exactly instead of guessing.
     */
    preReceiveStockSnapshot?: { status: string; serialNumber: string } | null;

    reversed?: boolean;
    reversedAt?: Date | null;
    reversedByUserId?: ObjectId | null;
    reversalReason?: string | null;

    createdAt: Date;
    updatedAt: Date;
}

export type RepairCycleSubject =
    | { kind: "rma_item"; serviceRequestId: ObjectId; originalSerialNumber: string; productId: ObjectId; rmaCode?: string }
    | { kind: "replacement_stock"; replacementStockId: ObjectId };
