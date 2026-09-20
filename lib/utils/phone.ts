/**
 * Phone numbers are stored exactly as they were typed ("+91 98765 43210",
 * "98765-43210", "9876543210" ...), so an exact string match misses contacts
 * whose number is the same but formatted differently. This builds a filter that
 * matches the same 10-digit Indian number regardless of spaces, dashes or a
 * leading +91 / 91 / 0. Anything that isn't a 10-digit local number (e.g. an
 * international number) falls back to the exact string.
 */
export function phoneMatchFilter(phone: string) {
    const digits = phone.replace(/\D/g, "");
    const local = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits.startsWith("0") && digits.length === 11 ? digits.slice(1) : digits;
    if (local.length !== 10) return { phone };
    const pattern = `^\\D*(?:(?:91|0)\\D*)?${local.split("").join("\\D*")}\\D*$`;
    return { $or: [{ phone }, { phone: { $regex: pattern } }] };
}
