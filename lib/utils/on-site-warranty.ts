/**
 * Warranty and part-cost rules for on-site jobs. Pure functions (no database),
 * shared by the server and the web screens.
 *
 * A product is OUT of warranty when any of these is true:
 *  - it failed from water damage, physical damage or high voltage;
 *  - the warranty period, counted from the sale date, has run out;
 *  - the customer has no invoice to prove the sale (the firm can override).
 * Otherwise it is IN warranty.
 */

export type WarrantyExclusion = "water_damage" | "physical_damage" | "high_voltage";
export type WarrantyReason = WarrantyExclusion | "expired" | "no_invoice";
export type WarrantyDecision = "in_warranty" | "out_of_warranty";

export const WARRANTY_EXCLUSIONS: WarrantyExclusion[] = ["water_damage", "physical_damage", "high_voltage"];

export const WARRANTY_REASON_LABELS: Record<WarrantyReason, string> = {
    water_damage: "Water damage",
    physical_damage: "Physical damage",
    high_voltage: "High voltage",
    expired: "Warranty period over",
    no_invoice: "No invoice to prove the sale",
};

export const MAX_WARRANTY_MONTHS = 120;
export const MAX_MONEY = 10_000_000;

export type WarrantyAssessmentInput = {
    /** Date of sale (from the invoice). Required unless there is no invoice. */
    saleDate?: Date | null;
    /** Warranty period in months. Required unless there is no invoice. */
    warrantyMonths?: number | null;
    exclusions: WarrantyExclusion[];
    noInvoice: boolean;
};

export type WarrantyAssessment = {
    decision: WarrantyDecision;
    reasons: WarrantyReason[];
    /** Last day of warranty, when the sale date and period are known. */
    expiresOn: Date | null;
};

const startOfUtcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/** Adds calendar months in UTC, keeping the day of month (or the month's last day, e.g. 31 Jan + 1 month = 28 Feb). */
export function addMonthsUtc(date: Date, months: number): Date {
    const y = date.getUTCFullYear();
    const m = date.getUTCMonth() + months;
    const targetYear = y + Math.floor(m / 12);
    const targetMonth = ((m % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, targetMonth, Math.min(date.getUTCDate(), lastDay)));
}

/** Parses "YYYY-MM-DD" (or an ISO string) to that day at UTC midnight; null if it isn't a real date. */
export function parseSaleDate(value: unknown): Date | null {
    if (value === null || value === undefined || value === "") return null;
    const d = new Date(String(value));
    if (Number.isNaN(d.getTime())) return null;
    return new Date(startOfUtcDay(d));
}

export function assessWarranty(input: WarrantyAssessmentInput, now: Date = new Date()): WarrantyAssessment {
    const { saleDate, warrantyMonths, exclusions, noInvoice } = input;

    for (const e of exclusions) {
        if (!WARRANTY_EXCLUSIONS.includes(e)) throw new Error("Unknown warranty condition.");
    }
    if (saleDate && startOfUtcDay(saleDate) > startOfUtcDay(now)) {
        throw new Error("The sale date can't be in the future.");
    }
    const monthsGiven = warrantyMonths !== null && warrantyMonths !== undefined;
    if (monthsGiven && (!Number.isInteger(warrantyMonths) || (warrantyMonths as number) < 0 || (warrantyMonths as number) > MAX_WARRANTY_MONTHS)) {
        throw new Error(`Warranty period must be a whole number of months (0–${MAX_WARRANTY_MONTHS}).`);
    }
    if (!noInvoice && (!saleDate || !monthsGiven)) {
        throw new Error("Enter the sale date and the warranty period, or mark that there is no invoice.");
    }

    const expiresOn = saleDate && monthsGiven ? addMonthsUtc(saleDate, warrantyMonths as number) : null;
    const reasons: WarrantyReason[] = [...new Set(exclusions)];
    if (noInvoice) reasons.push("no_invoice");
    // In warranty through the whole expiry day.
    if (expiresOn && startOfUtcDay(now) > startOfUtcDay(expiresOn)) reasons.push("expired");

    return { decision: reasons.length > 0 ? "out_of_warranty" : "in_warranty", reasons, expiresOn };
}

/** The decision that counts: the firm's override if there is one, else the engineer's assessment. */
export function effectiveWarrantyDecision(warranty: { decision: WarrantyDecision; override?: { decision: WarrantyDecision } | null } | null | undefined): WarrantyDecision | null {
    if (!warranty) return null;
    return warranty.override?.decision ?? warranty.decision;
}

/** A money amount from user input: a finite number ≥ 0, rounded to paise. */
export function parseMoney(value: unknown, label: string): number {
    const n = typeof value === "string" ? Number(value.trim()) : Number(value);
    if (value === "" || value === null || value === undefined || !Number.isFinite(n) || n < 0 || n > MAX_MONEY) {
        throw new Error(`${label} must be an amount of 0 or more.`);
    }
    return Math.round(n * 100) / 100;
}

/**
 * What the customer pays for a part repair. In warranty the parts (and the
 * service charge) are covered; out of warranty the customer pays both.
 */
export function amountToCollect(decision: WarrantyDecision, partsCost: number, serviceCharge: number): number {
    return decision === "in_warranty" ? 0 : Math.round((partsCost + serviceCharge) * 100) / 100;
}
