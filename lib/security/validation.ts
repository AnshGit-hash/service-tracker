import { ObjectId } from "mongodb";

/** Thrown for a request the caller can fix. Routes answer with `status` and `{ error: message }`. */
export class HttpError extends Error {
    constructor(message: string, public status: number = 400, public extra: Record<string, unknown> = {}) {
        super(message);
    }
}

/**
 * Returns [value] when it is a plain string no longer than [max], otherwise null.
 * Objects, arrays, numbers and operator documents such as `{ "$ne": null }` are all rejected,
 * so a client-supplied value can never reach a Mongo filter as anything but a literal.
 */
export function asString(value: unknown, max = 256): string | null {
    return typeof value === "string" && value.length <= max ? value : null;
}

/** Like [asString] but throws a 400 naming the field, and requires a non-empty (trimmed) value. */
export function requireString(value: unknown, field: string, max = 256): string {
    const str = asString(value, max);
    if (str === null || str.trim() === "") throw new HttpError(`${field} is required and must be text.`, 400);
    return str;
}

/** An optional string field: undefined/null/"" give undefined, anything that is not a string throws a 400. */
export function optionalString(value: unknown, field: string, max = 256): string | undefined {
    if (value === undefined || value === null || value === "") return undefined;
    const str = asString(value, max);
    if (str === null) throw new HttpError(`${field} must be text.`, 400);
    return str;
}

export function requireObjectId(value: unknown, field: string): ObjectId {
    const str = asString(value, 24);
    if (str === null || !/^[a-f0-9]{24}$/i.test(str)) throw new HttpError(`${field} is invalid.`, 400);
    return new ObjectId(str);
}

/** Parses a JSON request body that must be an object (not null, an array or a primitive). */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        throw new HttpError("Request body must be valid JSON.", 400);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new HttpError("Request body must be a JSON object.", 400);
    }
    return body as Record<string, unknown>;
}

/** A phone number a person could plausibly own: 10 to 15 digits once spaces, dashes and a leading + are removed. */
export function isPlausiblePhone(phone: string): boolean {
    if (!/^[+\d][\d\s\-()]*$/.test(phone)) return false;
    const digits = phone.replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15;
}

export function maskPhone(phone: string): string {
    const str = String(phone);
    return str.length > 4 ? `${"*".repeat(str.length - 4)}${str.slice(-4)}` : "****";
}

export function maskEmail(email: string): string {
    const [local = "", domain = ""] = String(email).split("@");
    if (!domain) return "";
    return `${local.slice(0, 1)}***@${domain}`;
}

/** "Asha Kumar" -> "A*** K***": enough to recognise your own account, not enough to identify someone else's. */
export function maskName(name: string): string {
    return String(name)
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => `${part.slice(0, 1)}***`)
        .join(" ");
}
