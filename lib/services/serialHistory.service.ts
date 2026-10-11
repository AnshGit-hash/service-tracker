import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { OnSiteRequest, WarrantyCarryOver } from "@/lib/models/onSiteRequest.model";
import type { ServiceRequest } from "@/lib/models/serviceRequest.model";
import { findReplacementLineage, serialRegex } from "@/lib/services/serviceRequest.service";
import { localPhoneDigits } from "@/lib/utils/phone";
import { parseSaleDate } from "@/lib/utils/on-site-warranty";
import { getAnchorMode, getAnchorView, getChain, resolveEffectiveDate, type AnchorView } from "@/lib/services/serialAnchor.service";

/**
 * What the system already knows about a serial number: every RMA and on-site job
 * it has been through, and whether it is a replacement unit (issued to replace
 * another one). Used while a call is being logged, so the office sees the
 * unit's past and a replaced unit keeps the warranty of the one it replaced.
 */

export type SerialRecord = {
    kind: "rma" | "on_site";
    id: string;
    /** RMA code or on-site ticket id. */
    reference: string;
    /** The serial as recorded on that job (an earlier unit's serial if this unit replaced it). */
    serial: string;
    date: Date;
    status: string;
    customerName: string;
    /** One line: what was wrong / what happened. */
    summary: string;
};

export type SerialReplacementInfo = {
    source: "rma" | "on_site";
    reference: string;
    issuedAt: Date;
    replacedSerial: string;
    /** True when the replaced unit belonged to the customer asking. */
    sameCustomer: boolean;
};

export type SerialHistory = {
    serial: string;
    /** The purchase-date anchor of this serial (additive; mode off reveals nothing). */
    anchor?: AnchorView;
    records: SerialRecord[];
    replacement: SerialReplacementInfo | null;
    /** Set when the customer asking owned the unit this one replaced: warranty counts from that purchase. */
    carryOver: WarrantyCarryOver | null;
    /** Every earlier serial in the replacement chain, newest first. */
    previousSerials: string[];
};

const MAX_RECORDS = 15;

const clip = (value: unknown, max: number) => {
    const s = String(value ?? "").trim().replace(/\s+/g, " ");
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

type Lineage = Awaited<ReturnType<typeof findReplacementLineage>>;

function carryOverFromLineage(same: Lineage["sameCustomer"]): WarrantyCarryOver | null {
    if (!same?.originalPurchaseDate) return null;
    const originalPurchaseDate = parseSaleDate(same.originalPurchaseDate);
    if (!originalPurchaseDate) return null;
    return {
        originalPurchaseDate,
        originalSerialNumber: same.originalSerialNumber || undefined,
        replacedSerialNumber: same.oldSerialNumber || undefined,
        issuedAt: new Date(same.issuedAt),
        reference: same.rmaCode,
        originalReference: same.originalRmaCode,
    };
}

/**
 * The warranty carry-over for [serial] when the customer asking [customerPhone]
 * was issued it as a replacement, else null. Only the same customer inherits a
 * purchase date: the same physical unit given to a stranger starts fresh.
 */
export async function resolveWarrantyCarryOver(firmId: string, serial: string, customerPhone: string): Promise<WarrantyCarryOver | null> {
    const trimmed = String(serial ?? "").trim();
    if (!trimmed || localPhoneDigits(customerPhone).length < 10) return null;
    const lineage = await findReplacementLineage(firmId, trimmed, undefined, { customerPhone });
    return carryOverFromLineage(lineage.sameCustomer);
}

/**
 * The WarrantyCarryOver of a serial that is a replacement, read from its anchor (mode on). Older clients and the PDFs
 * still read `warrantyCarryOver`, so it stays filled; null when the serial is not a replacement or its chain is undated.
 */
export async function carryOverFromAnchor(firmId: string, serial: string): Promise<WarrantyCarryOver | null> {
    const { anchor, date, root } = await resolveEffectiveDate(firmId, serial);
    if (!anchor || anchor.kind !== "replacement" || !date) return null;
    const chain = await getChain(firmId, serial);
    const parent = chain && chain.path.length > 1 ? chain.path[chain.path.length - 2] : null;
    return {
        originalPurchaseDate: date,
        originalSerialNumber: root?.serial,
        replacedSerialNumber: parent?.serial,
        issuedAt: new Date(anchor.issuedAt ?? anchor.createdAt),
        reference: anchor.issueRef?.code ?? anchor.firstRegistration?.code ?? "",
        originalReference: root?.doc?.firstRegistration?.code,
    };
}

export async function getSerialHistory(firmId: string, serial: string, opts: { customerPhone?: string; excludeRequestId?: string; role?: string } = {}): Promise<SerialHistory> {
    const target = String(serial ?? "").trim();
    const empty: SerialHistory = { serial: target, records: [], replacement: null, carryOver: null, previousSerials: [] };
    if (target.length < 3) return empty;

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(firmId);
    const lineage = await findReplacementLineage(firmId, target, undefined, { customerPhone: opts.customerPhone });

    // The unit's own serial, plus every unit it replaced (their jobs are part of its past).
    const previousSerials = [...lineage.history].reverse().map((h) => h.fromSerial).filter(Boolean);
    const seen = new Set<string>();
    const serials = [target, ...previousSerials].filter((s) => !seen.has(s.toLowerCase()) && !!seen.add(s.toLowerCase()));
    const patterns = serials.map(serialRegex);

    const records: SerialRecord[] = [];

    const rmas = await db
        .collection<ServiceRequest>("serviceRequests")
        .find({ firmId: firmObjectId, "servicedProducts.items.serialNumber": { $in: patterns } })
        .sort({ createdAt: -1 })
        .limit(MAX_RECORDS)
        .toArray();
    const contactIds = [...new Set(rmas.map((r) => r.contactId.toString()))].map((id) => new ObjectId(id));
    const contacts = contactIds.length
        ? await db.collection("contacts").find({ _id: { $in: contactIds } }, { projection: { name: 1 } }).toArray()
        : [];
    const contactName = new Map(contacts.map((c) => [c._id.toString(), String(c.name ?? "")]));
    for (const rma of rmas) {
        for (const product of rma.servicedProducts ?? []) {
            for (const item of product.items ?? []) {
                if (!patterns.some((p) => p.test(item.serialNumber ?? ""))) continue;
                records.push({
                    kind: "rma",
                    id: rma._id.toString(),
                    reference: rma.rmaCode,
                    serial: item.serialNumber,
                    date: rma.createdAt,
                    status: item.status,
                    customerName: contactName.get(rma.contactId.toString()) || "Unknown",
                    summary: clip(item.problemDescription, 140) || product.productName,
                });
            }
        }
    }

    const onSiteMatch: any = {
        firmId: firmObjectId,
        $or: [
            { "productDetails.serialNumber": { $in: patterns } },
            { "doaRequests.replacement.serialNumber": { $in: patterns } },
        ],
    };
    if (opts.excludeRequestId && ObjectId.isValid(opts.excludeRequestId)) onSiteMatch._id = { $ne: new ObjectId(opts.excludeRequestId) };
    const tickets = await db.collection<OnSiteRequest>("onSiteRequests").find(onSiteMatch).sort({ createdAt: -1 }).limit(MAX_RECORDS).toArray();
    for (const t of tickets) {
        const doa = (t.doaRequests ?? []).find((d) => d.status === "delivered");
        const ownSerial = patterns.some((p) => p.test(t.productDetails?.serialNumber ?? ""));
        const issuedHere = !ownSerial && !!doa && patterns.some((p) => p.test(doa.replacement?.serialNumber ?? ""));
        records.push({
            kind: "on_site",
            id: t._id.toString(),
            reference: t.ticketId,
            serial: issuedHere ? doa!.replacement!.serialNumber : t.productDetails?.serialNumber ?? "",
            date: t.createdAt,
            status: t.status,
            customerName: t.customerDetails?.name || "Unknown",
            summary: issuedHere
                ? `Issued as the replacement for ${doa!.faultySerialNumber}`
                : doa
                    ? `Beyond repair (DOA) — replaced with ${doa.replacement?.serialNumber ?? "a new unit"}`
                    : clip(t.closureDetails?.resolutionSummary, 140) || clip(t.productDetails?.problemDescription, 140),
        });
    }

    records.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const last = lineage.history[lineage.history.length - 1];
    const replacement: SerialReplacementInfo | null = last
        ? {
              source: last.source,
              reference: last.rmaCode,
              issuedAt: new Date(last.eventDate),
              replacedSerial: last.fromSerial,
              sameCustomer: !!lineage.sameCustomer,
          }
        : null;

    const mode = await getAnchorMode(firmId);
    const anchor = mode === "off" ? undefined : await getAnchorView(firmId, target, { role: opts.role });
    // Mode on: the anchor decides the carry-over, whoever asks (a re-issued unit follows the unit it now replaces).
    const carryOver = mode === "on" ? await carryOverFromAnchor(firmId, target) : opts.customerPhone ? carryOverFromLineage(lineage.sameCustomer) : null;

    return { serial: target, ...(anchor ? { anchor } : {}), records: records.slice(0, MAX_RECORDS), replacement, carryOver, previousSerials };
}
