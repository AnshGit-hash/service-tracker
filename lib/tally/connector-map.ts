// lib/tally/connector-map.ts
// What the Tally Connector sends, turned into what Tally Billing stores (docs/TALLY_CONNECTOR.md). Pure functions, no database:
// which vouchers are sales bills, the stored document, company names and keys, dates. The stored shape is the one the old
// DayBook XML importer wrote, so the search, the web view and the mobile tab read both kinds of document the same way.

/** What a company is filed under when Tally gives no name-independent key we can trust (yearly companies share a GUID). */
export const NAME_KEY_PREFIX = "name:";

export const MAX_SERIAL_LINES = 2000;
export const MAX_ITEMS = 1000;

// ---- small readers: a value from the connector is never trusted to be the type it should be ----

export function str(value: unknown, max = 300): string {
    if (value === undefined || value === null || typeof value === "object") return "";
    return String(value).replace(/\s+/g, " ").trim().slice(0, max);
}

export function num(value: unknown): number {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    if (typeof value !== "string") return 0;
    const n = Number(value.replace(/,/g, "").trim());
    return Number.isFinite(n) ? n : 0;
}

export function yes(value: unknown): boolean {
    if (typeof value === "boolean") return value;
    return typeof value === "string" && /^(yes|true|1)$/i.test(value.trim());
}

/** `YYYYMMDD` (Tally's own) or `YYYY-MM-DD`, as `YYYYMMDD`: the form Tally Billing stores and sorts by. '' when it is neither. */
export function compactDay(value: unknown): string {
    const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(str(value, 40));
    return m ? `${m[1]}${m[2]}${m[3]}` : "";
}

/** `YYYY-MM-DD` of a day given either way; '' when it is neither. */
export function dashedDay(value: unknown): string {
    const c = compactDay(value);
    return c ? `${c.slice(0, 4)}-${c.slice(4, 6)}-${c.slice(6, 8)}` : "";
}

// ---- companies ----

/** Company names as the connector compares them: spaces collapsed, case ignored. */
export function sameName(name: unknown): string {
    return String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function nameKey(name: unknown): string {
    return `${NAME_KEY_PREFIX}${sameName(name)}`;
}

const YEAR_TAIL = /[\s(\[-]*(\d{4})\s*[-–/]\s*(\d{2}|\d{4})[\s)\]]*$/;

/**
 * The financial year a company's name ends with ("Ansh Corporation (2025-26)" -> "2025-26"), as the old importer read it;
 * '' when the name carries none (one company holding every year).
 */
export function yearTagOf(name: unknown): string {
    const m = YEAR_TAIL.exec(String(name ?? "").trim());
    return m ? `${m[1]}-${m[2]}` : "";
}

/** A company's name without its year: "RKDK GROUP(2026-27)" and "Rkdk Group 2025-26" are the firm "RKDK GROUP" / "Rkdk Group". */
export function firmLabelOf(name: unknown): string {
    const text = String(name ?? "").replace(/\s+/g, " ").trim();
    const m = YEAR_TAIL.exec(text);
    const label = (m ? text.slice(0, m.index) : text).replace(/[\s(\[-]+$/, "").trim();
    return label || text;
}

/** The same firm whatever the case and punctuation of its name. */
export function firmKeyOf(name: unknown): string {
    return firmLabelOf(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The collection a firm's bills go in when the admin does not choose another: "Ansh Corporation" -> "ansh_corporation". */
export function suggestedCollection(name: unknown): string {
    const slug = firmLabelOf(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
    return slug.length >= 2 ? slug : "tally_bills";
}

/** A hyphen is allowed for the collections the old importer made ("smart-care"). */
export const COLLECTION_NAME = /^[a-z0-9][a-z0-9_-]{1,59}$/;

/** The Indian financial year a day falls in, as "2025-26". '' for no day. */
export function financialYearOf(day: string): string {
    const c = compactDay(day);
    if (!c) return "";
    const year = Number(c.slice(0, 4));
    const start = Number(c.slice(4, 6)) >= 4 ? year : year - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export interface KnownCompany {
    key: string;
    name: string;
    tallyGuid?: string;
}

export interface ReportedCompany {
    name: string;
    guid: string;
}

/**
 * The key each company open in Tally is filed under.
 *
 * - A company we know by that name keeps its key.
 * - A company renamed in Tally keeps its key too: it reports the Tally GUID of exactly one company we know, whose old name is
 *   no longer open, and the two names are not different years of one firm (a new year made by splitting a company keeps the
 *   GUID of the year before it, and is a company of its own).
 * - Any other is new, and filed under its name: yearly companies share a GUID, so the GUID alone never tells them apart.
 */
export function assignKeys(known: KnownCompany[], reported: ReportedCompany[]): { name: string; guid: string; key: string; renamedFrom?: string }[] {
    const openNames = new Set(reported.map((r) => sameName(r.name)));
    const byName = new Map(known.map((k) => [sameName(k.name), k]));
    const guidCount = new Map<string, number>();
    for (const r of reported) if (r.guid) guidCount.set(r.guid, (guidCount.get(r.guid) ?? 0) + 1);
    const taken = new Set<string>();
    return reported.map((r) => {
        const same = byName.get(sameName(r.name));
        if (same) {
            taken.add(same.key);
            return { name: r.name, guid: r.guid, key: same.key };
        }
        if (r.guid && guidCount.get(r.guid) === 1) {
            const holders = known.filter((k) => k.tallyGuid === r.guid);
            const [holder] = holders;
            if (holders.length === 1 && !taken.has(holder.key) && !openNames.has(sameName(holder.name)) && yearTagOf(holder.name) === yearTagOf(r.name)) {
                taken.add(holder.key);
                return { name: r.name, guid: r.guid, key: holder.key, renamedFrom: holder.name };
            }
        }
        return { name: r.name, guid: r.guid, key: nameKey(r.name) };
    });
}

/**
 * The companies that are an older year of their firm: every company of a firm but its latest (by the day its books begin, then
 * by its year, then by name). The connector reads an older year again only when asked to, never by itself.
 */
export function olderYears(companies: { key: string; name: string; booksFrom?: string }[]): Set<string> {
    const groups = new Map<string, typeof companies>();
    for (const c of companies) groups.set(firmKeyOf(c.name), [...(groups.get(firmKeyOf(c.name)) ?? []), c]);
    const older = new Set<string>();
    for (const group of groups.values()) {
        if (group.length < 2) continue;
        const rank = (c: (typeof companies)[number]) => `${yearTagOf(c.name) || "0000"}|${compactDay(c.booksFrom) || "00000000"}|${sameName(c.name)}`;
        const latest = [...group].sort((a, b) => rank(a).localeCompare(rank(b))).at(-1)!;
        for (const c of group) if (c.key !== latest.key) older.add(c.key);
    }
    return older;
}

// ---- vouchers ----

export interface IncomingItem {
    name: string;
    quantity: string;
    rate: string;
    amount: string;
    serial_numbers: string[];
}

export interface IncomingVoucher {
    guid: string;
    alterId: number;
    date: string;
    voucherType: string;
    baseType: string;
    voucherNumber: string;
    reference: string;
    partyName: string;
    partyGstin: string;
    cancelled: boolean;
    optional: boolean;
    items: IncomingItem[];
}

const trimNumber = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));

function itemOf(value: unknown): IncomingItem | null {
    if (!value || typeof value !== "object") return null;
    const v = value as Record<string, unknown>;
    const name = str(v.stockItemName, 300);
    if (!name) return null;
    const unit = str(v.unit, 40);
    const qty = num(v.qty);
    const rate = num(v.rate);
    const lines = Array.isArray(v.description) ? v.description : typeof v.description === "string" ? v.description.split(/\r?\n/) : [];
    return {
        name,
        quantity: `${trimNumber(qty)}${unit ? ` ${unit}` : ""}`,
        rate: `${rate.toFixed(2)}${unit ? `/${unit}` : ""}`,
        amount: Math.abs(num(v.amount)).toFixed(2),
        // The additional description typed under the item on the invoice, line by line: where the serial numbers are written.
        serial_numbers: lines.map((line) => str(line, 500)).filter(Boolean).slice(0, MAX_SERIAL_LINES),
    };
}

/** One voucher as the connector sends it (see tally-connector/src/parse.js `parseVouchers`), or null when it has no GUID or date. */
export function normalizeVoucher(value: unknown): IncomingVoucher | null {
    if (!value || typeof value !== "object") return null;
    const v = value as Record<string, unknown>;
    const guid = str(v.guid, 120);
    const date = compactDay(v.date);
    if (!guid || !date) return null;
    const bill = (v.bill && typeof v.bill === "object" ? v.bill : {}) as Record<string, unknown>;
    return {
        guid,
        alterId: num(v.alterId),
        date,
        voucherType: str(v.voucherType, 120),
        baseType: str(v.baseType, 60),
        voucherNumber: str(v.voucherNumber, 120),
        reference: str(v.reference, 200),
        partyName: str(v.partyLedgerName, 300) || str(bill.partyMailingName, 300),
        partyGstin: str(bill.partyGstin, 30),
        cancelled: yes(v.isCancelled),
        optional: yes(v.isOptional),
        items: (Array.isArray(v.items) ? v.items : []).map(itemOf).filter((i): i is IncomingItem => !!i).slice(0, MAX_ITEMS),
    };
}

/**
 * Is this a sales bill? The connector says which built-in type a voucher type is made from ("GST TAX INVOICE" is a Sales):
 * that decides. When Tally could not give its voucher types, each type comes as its own built-in type, and the name decides
 * as the old importer did (it has SALE or GST TAX INVOICE in it), orders, quotations and returns left out.
 */
export function isSalesVoucher(v: Pick<IncomingVoucher, "voucherType" | "baseType">): boolean {
    const base = v.baseType.toLowerCase();
    const type = v.voucherType.toLowerCase();
    if (base === "sales") return true;
    if (base && base !== type) return false;
    return /sale|gst tax invoice/.test(type) && !/order|quotation|return|challan/.test(type);
}

/** What Tally Billing keeps: a sales bill that is a real voucher (an optional one is only a draft in Tally). */
export function isKept(v: IncomingVoucher): boolean {
    return isSalesVoucher(v) && !v.optional;
}

export interface StoredVoucherFields {
    firm_name_from_file: string;
    financial_year: string;
    source_file: string;
    voucher_type: string;
    voucher_number: string;
    date: string;
    party_name: string;
    party_gstin: string;
    reference: string;
    items: IncomingItem[];
    company_key: string;
    guid: string;
    alter_id: number;
    base_type: string;
    cancelled: boolean;
    deleted_in_tally: boolean;
}

export const CONNECTOR_SOURCE = "tally-connector";

/** The stored document of a sales bill: the old importer's fields, then what tells the connector's copy apart. */
export function storedVoucher(v: IncomingVoucher, company: { key: string; name: string }): StoredVoucherFields {
    return {
        firm_name_from_file: company.name,
        financial_year: yearTagOf(company.name) || financialYearOf(v.date),
        source_file: CONNECTOR_SOURCE,
        voucher_type: v.voucherType,
        voucher_number: v.voucherNumber,
        date: v.date,
        party_name: v.partyName,
        party_gstin: v.partyGstin,
        reference: v.reference,
        items: v.items,
        company_key: company.key,
        guid: v.guid,
        alter_id: v.alterId,
        base_type: v.baseType,
        cancelled: v.cancelled,
        deleted_in_tally: false,
    };
}

/** What an old imported bill and the connector's copy of it have in common: number, type and day. */
export function legacyMatchKey(doc: Record<string, unknown>): string {
    return `${str(doc.voucher_number, 120)}\u0000${str(doc.voucher_type, 120).toLowerCase()}\u0000${compactDay(doc.date)}`;
}

/** A request counts as waiting until a run has started after it. */
export function waitingSince(requestedAt: Date | null | undefined, startedAt: Date | null | undefined): boolean {
    if (!(requestedAt instanceof Date)) return false;
    return !(startedAt instanceof Date) || startedAt.getTime() < requestedAt.getTime();
}
