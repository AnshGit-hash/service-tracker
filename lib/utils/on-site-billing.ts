import { assertOnsiteUploadUrl, type StorageBases } from "@/lib/utils/on-site-visit";
import { effectiveWarrantyDecision, parseMoney, type WarrantyDecision } from "@/lib/utils/on-site-warranty";

/**
 * What an on-site job costs the customer, and how the engineer collected it.
 * Pure functions, shared by the server and the web closing screen.
 *
 *  - A job that needed parts is billed exactly as the office approved it (the
 *    quote on each received part request). The engineer can't add to it.
 *  - Otherwise the engineer's service charge is what's due. An engineer can only
 *    charge once the warranty is checked and the product is out of warranty.
 *    The office can charge freely.
 *  - A DOA (product beyond repair, replaced by a new unit) is never charged.
 */

export type PaymentMode = "cash" | "online";
export const PAYMENT_MODES: PaymentMode[] = ["cash", "online"];
export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
    cash: "Cash",
    online: "Online (to the engineer's account)",
};

type PartLike = {
    status: string;
    items?: { name: string; quantity: number }[];
    quote?: { partsCost: number; serviceCharge: number; collectFromCustomer: number } | null;
};

export type BillingSource = "parts_quote" | "service_charge" | "none";

export type OnSiteBilling = {
    source: BillingSource;
    /** The warranty decision that counted (the office's override if any), or null if it wasn't checked. */
    warranty: WarrantyDecision | null;
    partsCost: number;
    serviceCharge: number;
    /** What the customer owes. */
    amountDue: number;
    /** Parts that were replaced (from the received part requests). */
    parts: { name: string; quantity: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeOnSiteBilling(
    request: { warranty?: { decision: WarrantyDecision; override?: { decision: WarrantyDecision } | null } | null; partRequests?: PartLike[] },
    opts: { serviceCharge?: unknown; enforceWarranty: boolean; doa?: boolean }
): OnSiteBilling {
    const warranty = effectiveWarrantyDecision(request.warranty ?? null);
    // A DOA unit is replaced free of charge, whatever else was quoted before it was found beyond repair.
    if (opts.doa) {
        const charged = opts.serviceCharge === undefined || opts.serviceCharge === null || opts.serviceCharge === "" ? 0 : parseMoney(opts.serviceCharge, "Service charge");
        if (charged > 0) throw new Error("A DOA replacement is free of charge.");
        return { source: "none", warranty, partsCost: 0, serviceCharge: 0, amountDue: 0, parts: [] };
    }
    const received = (request.partRequests ?? []).filter((p) => p.status === "received" && p.quote);
    const typed = opts.serviceCharge === undefined || opts.serviceCharge === null || opts.serviceCharge === "" ? 0 : parseMoney(opts.serviceCharge, "Service charge");

    if (received.length > 0) {
        if (typed > 0) throw new Error("The office has already set the charges for this job.");
        return {
            source: "parts_quote",
            warranty,
            partsCost: round2(received.reduce((s, p) => s + p.quote!.partsCost, 0)),
            serviceCharge: round2(received.reduce((s, p) => s + p.quote!.serviceCharge, 0)),
            amountDue: round2(received.reduce((s, p) => s + p.quote!.collectFromCustomer, 0)),
            parts: received.flatMap((p) => (p.items ?? []).map((i) => ({ name: i.name, quantity: i.quantity }))),
        };
    }

    if (typed > 0 && opts.enforceWarranty) {
        if (warranty === null) throw new Error("Check the warranty before charging the customer.");
        if (warranty === "in_warranty") throw new Error("This product is in warranty, so there is no charge.");
    }
    return { source: typed > 0 ? "service_charge" : "none", warranty, partsCost: 0, serviceCharge: typed, amountDue: typed, parts: [] };
}

export type PaymentInput = {
    mode?: unknown;
    amountCollected?: unknown;
    reference?: unknown;
    screenshotUrl?: unknown;
    notes?: unknown;
};

export type PaymentDetails = {
    mode: PaymentMode;
    amountDue: number;
    amountCollected: number;
    /** What is still owed. */
    balance: number;
    reference?: string;
    screenshotUrl?: string;
    notes?: string;
};

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/**
 * Checks how the customer paid. [required] is true for engineers: they must
 * record the payment whenever something is due, online payments need a
 * screenshot, and collecting less than the full amount needs a reason.
 * Returns null when nothing is due, or when the office closes without one.
 */
export function validatePayment(
    input: PaymentInput | null | undefined,
    amountDue: number,
    opts: { required: boolean; publicUrlBase: StorageBases }
): PaymentDetails | null {
    const hasInput = !!input && (input.mode !== undefined && input.mode !== null && input.mode !== "");
    if (amountDue <= 0) {
        if (hasInput && Number(input!.amountCollected) > 0) throw new Error("Nothing is due for this job, so there is no payment to record.");
        return null;
    }
    if (!hasInput) {
        if (opts.required) throw new Error("Record how the customer paid (cash or online).");
        return null;
    }

    const mode = String(input!.mode) as PaymentMode;
    if (!PAYMENT_MODES.includes(mode)) throw new Error("Choose cash or online.");
    const amountCollected = parseMoney(input!.amountCollected ?? amountDue, "Amount collected");
    if (amountCollected > amountDue) throw new Error(`The amount collected can't be more than the amount due (₹${amountDue}).`);

    const notes = text(input!.notes, 500);
    if (amountCollected < amountDue && notes.length < 3) throw new Error("Say why the full amount wasn't collected.");

    let screenshotUrl: string | undefined;
    if (mode === "online" && amountCollected > 0) {
        if (!input!.screenshotUrl) {
            if (opts.required) throw new Error("Upload a screenshot of the online payment.");
        } else {
            screenshotUrl = assertOnsiteUploadUrl(input!.screenshotUrl, opts.publicUrlBase, "payment screenshot");
        }
    }

    const reference = text(input!.reference, 100);
    return {
        mode,
        amountDue,
        amountCollected,
        balance: round2(amountDue - amountCollected),
        ...(reference ? { reference } : {}),
        ...(screenshotUrl ? { screenshotUrl } : {}),
        ...(notes ? { notes } : {}),
    };
}

export type DamagedItem = { name: string; note?: string };

/** The items the engineer found damaged. Names are 2–120 characters, at most 20 items. */
export function cleanDamagedItems(value: unknown): DamagedItem[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error("Damaged items must be a list.");
    if (value.length > 20) throw new Error("At most 20 damaged items can be listed.");
    return value.map((raw: any) => {
        const name = text(raw?.name, 120);
        if (name.length < 2) throw new Error("Each damaged item needs a name.");
        const note = text(raw?.note, 200);
        return { name, ...(note ? { note } : {}) };
    });
}
