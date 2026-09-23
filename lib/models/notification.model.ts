import { ObjectId } from "mongodb";

/** What a notification is about; drives the icon in the apps and where a tap goes. */
export type NotificationKind = "rma" | "onsite" | "challan" | "inquiry" | "system" | "directStockBill";

export interface Notification {
    _id?: ObjectId;

    /**
     * The one user this notification is for. Only that user can list it, read it
     * or mark it read. Notifications created before per-user delivery existed
     * have no recipient: they were firm-wide and are still shown to the firm's
     * admin(s) only.
     */
    recipientUserId?: ObjectId;

    /** The firm it relates to; null for platform-level ones (e.g. new inquiries). */
    firmId?: ObjectId | null;

    /** Headline. Older notifications only have `message`. */
    title?: string;
    /** Detail line (or the whole text for older notifications). */
    message: string;

    kind?: NotificationKind;
    /** The record it is about (an RMA id, an on-site request id, a challan id) so a tap can open it. */
    ref?: string;
    /** Human reference shown with it (RMA code, ticket id, challan number). */
    refLabel?: string;

    /** Kept for the older firm-admin feed. */
    type?: "payment_reminder" | "system_alert";

    isRead: boolean;
    readAt?: Date;
    createdAt: Date;
    createdByUserId?: ObjectId;

    /** Stops the same event notifying the same person twice. */
    dedupeKey?: string;
}
