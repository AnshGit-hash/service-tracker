// Serial numbers that change hands in a replacement, so a list search can find the customer by either one.
// An RMA keeps them on its status updates (details.replacements[]); an on-site ticket on its DOA requests.

import { isLiveUpdate } from "@/lib/utils/service-charges";

function clean(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Every serial in an RMA's replacements: the unit given to the customer (newSerial) and the one it replaced (oldSerial).
 * A replacement that was taken back (undone, reopened, or its receive reversed) is not one any more.
 */
export function rmaReplacementSerials(request: { statusUpdates?: { details?: Record<string, any> | null }[] | null } | null | undefined): string[] {
    const serials: string[] = [];
    for (const update of request?.statusUpdates ?? []) {
        const details = update?.details;
        if (!details || !isLiveUpdate(update)) continue;
        if (Array.isArray(details.replacements)) {
            for (const pair of details.replacements) {
                for (const serial of [clean(pair?.newSerial), clean(pair?.oldSerial)]) if (serial) serials.push(serial);
            }
        }
        // A unit a service center sent back in place of the customer's (recorded when serial anchoring is on).
        for (const serial of [clean(details.newSerialNumber), clean(details.newSerial)]) if (serial) serials.push(serial);
    }
    return serials;
}

/** The replacement unit of every DOA request that was not turned down, and the dead unit it stands in for. */
export function onSiteReplacementSerials(request: { doaRequests?: any[] | null } | null | undefined): string[] {
    const serials: string[] = [];
    for (const doa of request?.doaRequests ?? []) {
        if (!doa || doa.status === "rejected" || doa.status === "cancelled") continue;
        for (const serial of [clean(doa.replacement?.serialNumber), clean(doa.faultySerialNumber)]) if (serial) serials.push(serial);
    }
    return serials;
}

/** True when any serial contains the search text (already lower-cased and trimmed by the caller). */
export function anySerialMatches(serials: string[], lowercasedQuery: string): boolean {
    return serials.some((serial) => serial.toLowerCase().includes(lowercasedQuery));
}
