import type { ObjectId } from "mongodb";
import type { StartRule } from "@/lib/brand-warranty/rule";

/** Collections of the Brand Warranty module (docs/BRAND_WARRANTY.md). All firm-scoped; nothing here is shared with `companies` or `products`. */
export const WARRANTY_BRANDS = "warrantyBrands";
export const WARRANTY_PRODUCTS = "warrantyProducts";
export const WARRANTY_BATCHES = "warrantyBatches";
export const WARRANTY_SERIALS = "warrantySerials";
export const WARRANTY_COUNTERS = "warrantyCounters";
export const WARRANTY_MISSES = "warrantyMisses";

export interface WarrantyBrand {
    _id: ObjectId;
    firmId: ObjectId;
    name: string;
    /** Upper-cased name: unique in the whole install, because the public page offers brands by name. */
    nameKey: string;
    /** In the public address: /warranty?brand=<slug>. Never changes once given, so printed links keep working. */
    slug: string;
    logoUrl: string | null;
    website: string | null;
    supportPhone: string | null;
    supportEmail: string | null;
    /** Terms given to the serials entered from now on. */
    startRule: StartRule;
    extraMonths: number;
    /** On the public page. */
    listed: boolean;
    createdAt: Date;
    updatedAt: Date;
    createdBy: ObjectId;
}

export interface WarrantyProduct {
    _id: ObjectId;
    firmId: ObjectId;
    brandId: ObjectId;
    name: string;
    modelNo: string;
    modelKey: string;
    category: string | null;
    warrantyMonths: number;
    createdAt: Date;
    updatedAt: Date;
    createdBy: ObjectId;
}

export type SerialSource = "list" | "range" | "file" | "generated";

/** One entry of serials: the same product, manufacturing date and terms. */
export interface WarrantyBatch {
    _id: ObjectId;
    firmId: ObjectId;
    brandId: ObjectId;
    productId: ObjectId;
    reference: string | null;
    manufacturedOn: Date;
    warrantyMonths: number;
    startRule: StartRule;
    extraMonths: number;
    source: SerialSource;
    count: number;
    firstSerial: string;
    lastSerial: string;
    createdAt: Date;
    createdBy: ObjectId;
    createdByName: string;
}

export interface SerialChange {
    at: Date;
    byUserId: ObjectId;
    byName: string;
    what: "saleDate" | "status";
    from: string | null;
    to: string | null;
    note?: string;
}

export interface WarrantySerial {
    _id: ObjectId;
    firmId: ObjectId;
    brandId: ObjectId;
    productId: ObjectId;
    batchId: ObjectId;
    serial: string;
    /** Unique within the brand. */
    serialKey: string;
    looseKey: string;
    manufacturedOn: Date;
    /** The terms promised when it was registered. */
    warrantyMonths: number;
    startRule: StartRule;
    extraMonths: number;
    saleDate: Date | null;
    status: "active" | "blocked";
    changes: SerialChange[];
    createdAt: Date;
    updatedAt: Date;
}

/** A serial somebody checked that the brand never registered: a typing mistake, a unit not entered yet, or a copy. */
export interface WarrantyMiss {
    _id: ObjectId;
    firmId: ObjectId;
    brandId: ObjectId;
    serialKey: string;
    count: number;
    firstAt: Date;
    lastAt: Date;
}
