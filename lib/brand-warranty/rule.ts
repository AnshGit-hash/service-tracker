// lib/brand-warranty/rule.ts
// The warranty of one unit a brand produced (docs/BRAND_WARRANTY.md). One pure function: the brand's screens and the public
// page both show its answer. Days are calendar days held as UTC midnight (lib/utils/serial-key.ts); "today" is the India day.

import { addMonthsUtc, MAX_WARRANTY_MONTHS } from "@/lib/utils/on-site-warranty";

export { MAX_WARRANTY_MONTHS };

/**
 * When the warranty starts:
 *  - `sale`: on the sale date when it is known; until then on the manufacturing date, with the brand's extra months added so
 *    that time in a shop does not eat the customer's warranty.
 *  - `manufacture`: always on the manufacturing date.
 */
export type StartRule = "sale" | "manufacture";
export const START_RULES: readonly StartRule[] = ["sale", "manufacture"];

export const DEFAULT_START_RULE: StartRule = "sale";
export const DEFAULT_EXTRA_MONTHS = 3;
export const MAX_EXTRA_MONTHS = 24;

/** What was promised for the unit. Copied onto it when it is registered, so a later change of the product or brand never alters it. */
export interface WarrantyTerms {
    warrantyMonths: number;
    startRule: StartRule;
    extraMonths: number;
}

export interface WarrantyFacts extends WarrantyTerms {
    manufacturedOn: Date;
    saleDate?: Date | null;
    /** Withdrawn by the brand (stolen, scrapped, replaced): no warranty whatever the dates say. */
    blocked?: boolean;
}

/** `extra` = past the warranty months, inside the extra months of a unit whose sale date is not known. */
export type WarrantyStatus = "active" | "extra" | "expired" | "none" | "blocked";

export interface WarrantyAnswer {
    status: WarrantyStatus;
    basis: "sale" | "manufacture";
    startsOn: Date;
    /** Last covered day of the warranty months (the day itself is covered). Null when the product has no warranty. */
    coveredThrough: Date | null;
    /** Last day including the extra months, when they apply; otherwise null. */
    extraThrough: Date | null;
    /** Whole days left including today, 0 when over. */
    daysLeft: number;
}

const DAY_MS = 86_400_000;

export function resolveWarranty(facts: WarrantyFacts, today: Date): WarrantyAnswer {
    const sold = facts.startRule === "sale" && facts.saleDate ? facts.saleDate : null;
    const startsOn = sold ?? facts.manufacturedOn;
    const basis = sold ? "sale" : "manufacture";
    const months = facts.warrantyMonths;
    if (months <= 0) return { status: facts.blocked ? "blocked" : "none", basis, startsOn, coveredThrough: null, extraThrough: null, daysLeft: 0 };

    const extraMonths = facts.startRule === "sale" && !sold ? facts.extraMonths : 0;
    const coveredThrough = addMonthsUtc(startsOn, months);
    const extraThrough = extraMonths > 0 ? addMonthsUtc(startsOn, months + extraMonths) : null;
    const last = extraThrough ?? coveredThrough;
    if (facts.blocked) return { status: "blocked", basis, startsOn, coveredThrough, extraThrough, daysLeft: 0 };

    const status: WarrantyStatus = today <= coveredThrough ? "active" : today <= last ? "extra" : "expired";
    const daysLeft = status === "expired" ? 0 : Math.round((last.getTime() - today.getTime()) / DAY_MS) + 1;
    return { status, basis, startsOn, coveredThrough, extraThrough, daysLeft };
}

const EARLIEST = new Date(Date.UTC(2000, 0, 1));

/** Why a manufacturing date cannot be right, or null. */
export function manufactureDateProblem(day: Date, today: Date): string | null {
    if (day > today) return "The manufacturing date can't be in the future.";
    if (day < EARLIEST) return "The manufacturing date can't be before the year 2000.";
    return null;
}

/** Why a sale date cannot be right for a unit made on `manufacturedOn`, or null. */
export function saleDateProblem(day: Date, manufacturedOn: Date, today: Date): string | null {
    if (day > today) return "The sale date can't be in the future.";
    if (day < manufacturedOn) return "The sale date can't be before the manufacturing date.";
    return null;
}
