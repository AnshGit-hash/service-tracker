/** Pure helpers for on-site service centers (branches): pincodes, part names and the "which center?" suggestion. */

const PINCODE = /^\d{6}$/;

/** "110001, 110002 110003" or an array -> unique valid 6-digit pincodes. Invalid entries are reported, not dropped. */
export function parsePincodes(input: unknown): { pincodes: string[]; invalid: string[] } {
    const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\s,;]+/) : [];
    const pincodes: string[] = [];
    const invalid: string[] = [];
    for (const item of raw) {
        const value = String(item ?? "").trim();
        if (!value) continue;
        if (!PINCODE.test(value)) {
            invalid.push(value);
            continue;
        }
        if (!pincodes.includes(value)) pincodes.push(value);
    }
    return { pincodes, invalid };
}

export const isPincode = (value: unknown) => PINCODE.test(String(value ?? "").trim());

/** What "the same part" means: ignores case and extra spaces. */
export function partNameKey(name: unknown): string {
    return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function cleanPartName(name: unknown): string {
    return String(name ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
}

export type BranchForSuggestion = { id: string; name: string; status: string; pincode?: string | null; servicePincodes?: string[] };
export type BranchSuggestion = { branchId: string; score: number; reason: string };

/**
 * Ranks active centers for a customer pincode: a center that lists the pincode as served comes
 * first, then one located in it, then ones sharing its first 4 / 3 digits (same area / district).
 * Nothing is suggested when no center is close enough; the office then picks by hand.
 */
export function suggestBranches(branches: BranchForSuggestion[], customerPincode: unknown): BranchSuggestion[] {
    const pin = String(customerPincode ?? "").trim();
    if (!PINCODE.test(pin)) return [];
    const out: BranchSuggestion[] = [];
    for (const b of branches) {
        if (b.status !== "active") continue;
        const own = String(b.pincode ?? "").trim();
        let best: BranchSuggestion | null = null;
        const consider = (score: number, reason: string) => {
            if (!best || score > best.score) best = { branchId: b.id, score, reason };
        };
        if ((b.servicePincodes ?? []).includes(pin)) consider(100, `Serves ${pin}`);
        if (own === pin) consider(90, `Located in ${pin}`);
        const near = [...(b.servicePincodes ?? []), own].filter((p) => PINCODE.test(p));
        if (near.some((p) => p.slice(0, 4) === pin.slice(0, 4))) consider(60, "Same area");
        else if (near.some((p) => p.slice(0, 3) === pin.slice(0, 3))) consider(40, "Same district");
        if (best) out.push(best);
    }
    return out.sort((a, b) => b.score - a.score);
}
