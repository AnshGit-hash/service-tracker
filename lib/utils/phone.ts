/**
 * Phone numbers are stored exactly as they were typed ("+91 98765 43210",
 * "98765-43210", "9876543210" ...), so an exact string match misses contacts
 * whose number is the same but formatted differently. This builds a filter that
 * matches the same 10-digit Indian number regardless of spaces, dashes or a
 * leading +91 / 91 / 0. Anything that isn't a 10-digit local number (e.g. an
 * international number) falls back to the exact string.
 */
export function phoneMatchFilter(phone: string, field = "phone") {
    const local = localPhoneDigits(phone);
    if (local.length !== 10) return { [field]: phone };
    const pattern = `^\\D*(?:(?:91|0)\\D*)?${local.split("").join("\\D*")}\\D*$`;
    return { $or: [{ [field]: phone }, { [field]: { $regex: pattern } }] };
}

/** The digits of a phone number without a leading +91 / 91 / 0 (so two spellings of one number compare equal). */
export function localPhoneDigits(phone: string | null | undefined): string {
    const digits = String(phone ?? "").replace(/\D/g, "");
    return digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits.startsWith("0") && digits.length === 11 ? digits.slice(1) : digits;
}

/** True for a 10-digit Indian mobile number, however it was typed. */
export function isValidPhone10(phone: string | null | undefined): boolean {
    return localPhoneDigits(phone).length === 10;
}

/** Whether two contacts have the same number: 10-digit numbers however they were typed, anything else only when written the same. */
export function sameContactPhone(a: string | null | undefined, b: string | null | undefined): boolean {
    if (isValidPhone10(a) && isValidPhone10(b)) return localPhoneDigits(a) === localPhoneDigits(b);
    return String(a ?? "").trim() === String(b ?? "").trim();
}

/** The contact with this number, or undefined. Of several (saved twice in the past), the one written the same way comes first. */
export function contactByPhone<T extends { phone: string }>(contacts: T[], phone: string): T | undefined {
    return contacts.find((c) => c.phone === phone.trim()) ?? contacts.find((c) => sameContactPhone(c.phone, phone));
}

/**
 * One canonical key for a phone number, however it was typed ("+91 98765 43210", "098765-43210", "9876543210"
 * all give "9876543210"). Use it for rate-limit buckets and OTP lookups so format variants share one bucket.
 */
export function phoneKey(phone: string | null | undefined): string {
    return localPhoneDigits(phone);
}

/** Canonical key for a login / reset identifier: an email lower-cased, anything else treated as a phone number. */
export function identifierKey(identifier: string): string {
    const trimmed = identifier.trim();
    if (trimmed.includes("@")) return trimmed.toLowerCase();
    return phoneKey(trimmed) || trimmed.toLowerCase();
}
