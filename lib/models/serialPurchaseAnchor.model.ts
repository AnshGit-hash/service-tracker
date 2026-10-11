import { ObjectId } from "mongodb";

export const SERIAL_ANCHOR_COLLECTION = "serialPurchaseAnchors";

export type SerialAnchorMode = "off" | "shadow" | "on";

export type AnchorKind = "root" | "replacement";

/** How the current date of a root was set ("inherited" is only used on replacements, whose date lives on their root). */
export type AnchorSource = "first_registration" | "dated_later" | "staff_correction" | "backfill" | "direct_sale" | "inherited";

export type AnchorJobKind = "rma" | "on_site" | "direct_bill" | "backfill";

export type IssueKind = "rma_same_day" | "rma_service_center" | "onsite_doa" | "manual";

export type AnchorAction =
    | "created"
    | "dated"
    | "edited_at_source"
    | "corrected"
    | "linked"
    | "unlinked"
    | "reissued"
    | "new_sale"
    | "backfilled"
    | "grandfathered"
    | "grandfather_reviewed";

/** The job that first registered the serial. */
export interface AnchorFirstRegistration {
    kind: AnchorJobKind;
    id: string;
    code: string;
    at: Date;
    byUserId: ObjectId | null;
}

/** The customer who holds the unit now. Display and change detection only; never exposed to other customers. */
export interface AnchorOwner {
    contactId?: ObjectId | null;
    phoneDigits?: string;
    name: string;
    since: Date;
    ref?: string;
}

export interface IssueRef {
    kind: IssueKind;
    /** Unique per replacement event, e.g. "rma:<statusUpdateId>:<newKey>"; unlinking matches on it. */
    ref: string;
    id: string;
    code: string;
    stockItemId?: ObjectId | null;
}

export interface GrandfatherJob {
    kind: "rma" | "on_site";
    id: string;
    code: string;
    at: Date;
}

/**
 * D18, migration only: the first-registration date would have cut 3 or more months of cover, so the root keeps the date of
 * the job that gave the most cover. `purchaseDate` of the anchor holds [keptDate] while the flag is active.
 */
export interface Grandfathered {
    firstRegistrationDate: Date;
    firstRegistrationJob: GrandfatherJob;
    keptDate: Date;
    keptFromJob: GrandfatherJob;
    warrantyMonths: number | null;
    firstCoveredThrough: Date;
    keptCoveredThrough: Date;
    monthsLost: number;
    daysLost: number;
    runId: string;
    at: Date;
    reviewedAt?: Date;
    reviewedBy?: ObjectId;
    reviewNote?: string;
}

/** The part of an anchor that changes with events. History keeps it before and after each event. */
export interface AnchorState {
    kind: AnchorKind;
    purchaseDate: Date | null;
    source: AnchorSource;
    rootKey: string | null;
    replacedFromKey: string | null;
    depth: number;
    issuedAt: Date | null;
    issueRef: IssueRef | null;
    currentOwner: AnchorOwner | null;
    /** Business time of the event that set this state; an older event never replaces a newer state. */
    stateAt: Date;
    /** Set on a root that was re-issued as a replacement while other units still point at it: they keep its old date. */
    detachedRoot?: { serialKey: string; serial: string; purchaseDate: Date | null; source: AnchorSource } | null;
    /** Set by the backfill's grandfathering pass (roots only); cleared by a correction, a new sale or a re-issue of the root. */
    grandfathered?: Grandfathered | null;
}

export interface AnchorHistoryEntry {
    at: Date;
    /** Business time of the event (when it differs from the time it was saved). */
    eventAt?: Date;
    byUserId: ObjectId | null;
    byName?: string;
    action: AnchorAction;
    before: AnchorState | null;
    after: AnchorState | null;
    reason?: string;
    ref?: string;
    note?: string;
    /** True when an older event arrived late and was stored without changing the current state. */
    outOfOrder?: boolean;
}

export interface SerialPurchaseAnchor extends AnchorState {
    _id: ObjectId;
    firmId: ObjectId;
    serialKey: string;
    /** As first typed. */
    serial: string;
    companyId?: ObjectId | null;
    companyName?: string;
    productId?: ObjectId | null;
    productName?: string;
    firstRegistration: AnchorFirstRegistration;
    /** Cache of the root's date for lists and reports. Truth is the root document. */
    effectivePurchaseDate: Date | null;
    version: number;
    history: AnchorHistoryEntry[];
    /** Set by the backfill run that wrote this anchor, so the run can be rolled back. */
    backfillRunId?: string;
    createdAt: Date;
    updatedAt: Date;
}
