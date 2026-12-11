/**
 * What a new on-site ticket can carry beyond the customer, product and issue:
 * the kind of visit, how urgent it is, where exactly to go, when the customer
 * bought the product (for the warranty check) and, optionally, who goes and when.
 *
 * Everything here is pure: the web form, the app and the API all read the same
 * lists and the server re-checks every value, so a client can't store anything
 * the form wouldn't have offered.
 */
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { assertOnsiteUploadUrl, type StorageBases } from "@/lib/utils/on-site-visit";
import { isValidPhone10 } from "@/lib/utils/phone";

export const SERVICE_TYPES = [
    { value: "repair", label: "Repair" },
    { value: "maintenance", label: "Maintenance / servicing" },
    { value: "inspection", label: "Inspection / diagnosis" },
    { value: "amc", label: "AMC visit" },
] as const;

export const PRIORITIES = [
    { value: "normal", label: "Normal" },
    { value: "urgent", label: "Urgent" },
] as const;

export const ISSUE_CATEGORIES = [
    { value: "not_working", label: "Not working / no power" },
    { value: "performance", label: "Poor performance" },
    { value: "noise_or_leak", label: "Noise, smell or leak" },
    { value: "physical_damage", label: "Physical damage" },
    { value: "display_or_controls", label: "Display or controls" },
    { value: "other", label: "Other" },
] as const;

export const TIME_SLOTS = [
    { value: "anytime", label: "Any time", startHour: 9 },
    { value: "morning", label: "Morning (9 am – 12 pm)", startHour: 9 },
    { value: "afternoon", label: "Afternoon (12 – 4 pm)", startHour: 12 },
    { value: "evening", label: "Evening (4 – 7 pm)", startHour: 16 },
] as const;

export type OnSiteServiceType = (typeof SERVICE_TYPES)[number]["value"];
export type OnSitePriority = (typeof PRIORITIES)[number]["value"];
export type OnSiteIssueCategory = (typeof ISSUE_CATEGORIES)[number]["value"];
export type OnSiteTimeSlot = (typeof TIME_SLOTS)[number]["value"];

export interface OnSiteSiteDetails {
    landmark?: string;
    mapLink?: string;
    contactName?: string;
    contactPhone?: string;
    preferredTimeSlot?: OnSiteTimeSlot;
}

export interface OnSiteTicketExtras {
    serviceType: OnSiteServiceType;
    priority: OnSitePriority;
    issueCategory: OnSiteIssueCategory | "";
    siteDetails: OnSiteSiteDetails;
    /** From the `billingDetails` the office typed. Absent keys stay absent so an edit leaves them alone. */
    warrantyMonths: number | null;
    invoiceUrl: string;
}

const oneOf = <T extends { value: string }>(list: readonly T[], value: unknown, what: string, fallback: T["value"] | ""): T["value"] | "" => {
    if (value === undefined || value === null || value === "") return fallback;
    const hit = list.find((o) => o.value === value);
    if (!hit) throw new OnSiteFlowError(`Choose a valid ${what}.`);
    return hit.value;
};

const text = (value: unknown, max: number, what: string): string => {
    const v = String(value ?? "").trim();
    if (v.length > max) throw new OnSiteFlowError(`${what} is too long (at most ${max} characters).`);
    return v;
};

/** A link people can open on a phone: http(s) only, no spaces. */
export function cleanMapLink(value: unknown): string {
    const v = text(value, 500, "The map link");
    if (!v) return "";
    if (!/^https?:\/\/\S+$/i.test(v)) throw new OnSiteFlowError("The map link must start with http:// or https://.");
    return v;
}

export function cleanSiteDetails(input: any): OnSiteSiteDetails {
    const d = input && typeof input === "object" ? input : {};
    const contactPhone = text(d.contactPhone, 30, "The on-site contact number");
    if (contactPhone && !isValidPhone10(contactPhone)) {
        throw new OnSiteFlowError("Please enter a valid 10-digit on-site contact number.");
    }
    const contactName = text(d.contactName, 100, "The on-site contact name");
    const slot = oneOf(TIME_SLOTS, d.preferredTimeSlot, "visit time slot", "");
    const out: OnSiteSiteDetails = {};
    const landmark = text(d.landmark, 200, "The landmark");
    if (landmark) out.landmark = landmark;
    const mapLink = cleanMapLink(d.mapLink);
    if (mapLink) out.mapLink = mapLink;
    if (contactName) out.contactName = contactName;
    if (contactPhone) out.contactPhone = contactPhone;
    if (slot) out.preferredTimeSlot = slot as OnSiteTimeSlot;
    return out;
}

/** The day the customer bought it: a real date, not in the future, not absurdly old. */
export function cleanPurchaseDate(value: unknown, now = new Date()): Date | null {
    if (value === undefined || value === null || value === "") return null;
    const d = new Date(value as string);
    if (Number.isNaN(d.getTime())) throw new OnSiteFlowError("The purchase date is not a valid date.");
    if (d.getTime() > now.getTime() + 24 * 3600 * 1000) throw new OnSiteFlowError("The purchase date can't be in the future.");
    if (d.getFullYear() < now.getFullYear() - 30) throw new OnSiteFlowError("The purchase date is too far back to be right.");
    return d;
}

export function cleanWarrantyMonths(value: unknown): number | null {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 120) throw new OnSiteFlowError("Warranty months must be a whole number from 0 to 120.");
    return n;
}

/**
 * The extras of a ticket, validated. [invoiceBase] is the storage URL prefix the
 * invoice photo has to come from; pass it only when an invoice may be attached.
 */
export function cleanTicketExtras(
    body: { serviceType?: unknown; priority?: unknown; issueCategory?: unknown; siteDetails?: unknown; billingDetails?: any },
    publicUrlBase: StorageBases
): OnSiteTicketExtras {
    const billing = body.billingDetails ?? {};
    const invoiceUrl = String(billing.invoiceUrl ?? "").trim();
    return {
        serviceType: oneOf(SERVICE_TYPES, body.serviceType, "service type", "repair") as OnSiteServiceType,
        priority: oneOf(PRIORITIES, body.priority, "priority", "normal") as OnSitePriority,
        issueCategory: oneOf(ISSUE_CATEGORIES, body.issueCategory, "issue category", "") as OnSiteIssueCategory | "",
        siteDetails: cleanSiteDetails(body.siteDetails),
        warrantyMonths: cleanWarrantyMonths(billing.warrantyMonths),
        invoiceUrl: invoiceUrl ? assertOnsiteUploadUrl(invoiceUrl, publicUrlBase, "invoice photo") : "",
    };
}

export interface CleanAssignment {
    engineerId: string;
    expectedVisitAt: Date | null;
    notes: string;
}

/** Turns a date (`yyyy-mm-dd`) and a time slot into the visit time stored on the ticket. */
export function visitTimeFor(date: string, slot: OnSiteTimeSlot | "" | undefined): string {
    const startHour = TIME_SLOTS.find((s) => s.value === slot)?.startHour ?? 9;
    return `${date}T${String(startHour).padStart(2, "0")}:00:00`;
}

/**
 * The "assign while creating" part of a ticket. Returns null when none was asked
 * for. The visit time may be a little in the past (a slot earlier today) but not a
 * different day.
 */
export function cleanAssignment(input: any, now = new Date()): CleanAssignment | null {
    if (!input || typeof input !== "object" || !input.engineerId) return null;
    const engineerId = String(input.engineerId);
    if (!/^[0-9a-f]{24}$/i.test(engineerId)) throw new OnSiteFlowError("Choose a valid engineer.");
    let expectedVisitAt: Date | null = null;
    if (input.expectedVisitAt) {
        expectedVisitAt = new Date(input.expectedVisitAt);
        if (Number.isNaN(expectedVisitAt.getTime())) throw new OnSiteFlowError("The visit time is not a valid date.");
        if (expectedVisitAt.getTime() < now.getTime() - 24 * 3600 * 1000) throw new OnSiteFlowError("The visit date is in the past.");
    }
    return { engineerId, expectedVisitAt, notes: text(input.notes, 500, "The assignment note") };
}
