import crypto from "crypto";
import type { Db } from "mongodb";

// Upper-case letters and digits without the look-alikes I, O, 0 and 1, so a code read off a printed slip or typed
// on a phone is hard to get wrong. Chosen from crypto.randomInt, never derived from an ObjectId (whose tail is a
// counter, which made the old codes near-sequential and walkable).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Length of the random part. Kept at 6 because the mobile app's scanner only recognises `YYYY-` plus exactly six
 * letters or digits (smart_care_flutter/lib/widgets/scan_screen.dart, looksLikeRmaCode). Raise it, together with
 * that pattern, once the app is updated: 8 characters would give about 10^12 combinations instead of 10^9.
 */
const SUFFIX_LENGTH = 6;
const MAX_ATTEMPTS = 10;

export function randomRmaSuffix(length: number = SUFFIX_LENGTH): string {
    let suffix = "";
    for (let i = 0; i < length; i++) suffix += ALPHABET[crypto.randomInt(ALPHABET.length)];
    return suffix;
}

/** A new RMA code that no existing request uses. Existing codes are never touched. */
export async function generateRmaCode(db: Db): Promise<string> {
    const year = new Date().getFullYear();
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const code = `${year}-${randomRmaSuffix()}`;
        const taken = await db.collection("serviceRequests").findOne({ rmaCode: code }, { projection: { _id: 1 } });
        if (!taken) return code;
    }
    throw new Error("Could not generate a unique RMA code. Please try again.");
}

/** Shape check for an RMA code typed into the public tracker (old 6-hex codes and new random ones both pass). */
export function looksLikeRmaCode(value: string): boolean {
    return /^\d{4}-[A-Za-z0-9]{4,12}$/.test(value);
}
