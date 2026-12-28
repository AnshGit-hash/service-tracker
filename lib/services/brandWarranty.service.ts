// lib/services/brandWarranty.service.ts
// Brand Warranty (docs/BRAND_WARRANTY.md): a brand's products and the serial numbers it produced, and the public answer to
// "is this unit under warranty?". Self-contained: it reads and writes only its own collections and uses the firm record only to
// know whether the module is on.

import { ObjectId, type Db, type Filter } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { limitsEnforcementMode } from "@/lib/entitlements/config";
import { FeatureDisabledError } from "@/lib/entitlements/errors";
import { getEntitlements } from "@/lib/entitlements/resolver";
import type { DecodedToken } from "@/lib/models/user.model";
import {
    WARRANTY_BATCHES, WARRANTY_BRANDS, WARRANTY_COUNTERS, WARRANTY_MISSES, WARRANTY_PRODUCTS, WARRANTY_SERIALS,
    type SerialSource, type WarrantyBatch, type WarrantyBrand, type WarrantyMiss, type WarrantyProduct, type WarrantySerial,
} from "@/lib/models/brandWarranty.model";
import {
    DEFAULT_EXTRA_MONTHS, DEFAULT_START_RULE, MAX_EXTRA_MONTHS, MAX_WARRANTY_MONTHS, START_RULES, manufactureDateProblem, resolveWarranty, saleDateProblem,
    type StartRule, type WarrantyAnswer, type WarrantyStatus,
} from "@/lib/brand-warranty/rule";
import { MAX_SERIALS_PER_ENTRY, expandRange, looseKeyOf, numberedSerial, serialProblem } from "@/lib/brand-warranty/serials";
import { HttpError, isPlausiblePhone, optionalString, requireObjectId, requireString } from "@/lib/security/validation";
import { dayString, istDay, serialKeyOf, toUtcDay } from "@/lib/utils/serial-key";

export const MODULE = "brand-warranty" as const;
const PAGE_SIZE = 50;
/** Problem lists sent back to the screen are cut here; the counts are always complete. */
const LISTED = 50;

// ---------------------------------------------------------------------------------------------------------------------
// Access and plumbing
// ---------------------------------------------------------------------------------------------------------------------

export interface Actor {
    firmId: ObjectId;
    userId: ObjectId;
    name: string;
}

/**
 * The signed-in user as an actor of their firm. The module is off until it is switched on for the firm, and that is checked here
 * whatever ENTITLEMENTS_ENFORCEMENT says: the shadow rollout exists so that firms keep what they already had, and nobody had this.
 */
export async function brandActor(token: DecodedToken): Promise<Actor> {
    if (!token.firmId || !ObjectId.isValid(token.firmId)) throw new HttpError("Firm information is missing.", 403);
    if (!(await getEntitlements(token.firmId)).modules[MODULE]) throw new FeatureDisabledError(MODULE);
    return { firmId: new ObjectId(token.firmId), userId: new ObjectId(token.id), name: token.name ?? "" };
}

/** Whether a brand's firm is served on the public page: the module is on and the firm is not blocked. A failed check answers no. */
async function firmServed(firmId: ObjectId): Promise<boolean> {
    try {
        const ent = await getEntitlements(String(firmId));
        if (!ent.modules[MODULE]) return false;
        return !(ent.access.state === "blocked" && limitsEnforcementMode() === "on");
    } catch (error) {
        console.error("[brand-warranty] could not read the firm's modules:", error instanceof Error ? error.message : error);
        return false;
    }
}

const indexesReady = new Map<string, Promise<void>>();

function ensureIndexes(db: Db): Promise<void> {
    const key = db.databaseName;
    let ready = indexesReady.get(key);
    if (!ready) {
        ready = (async () => {
            await Promise.all([
                db.collection(WARRANTY_BRANDS).createIndexes([{ key: { nameKey: 1 }, unique: true }, { key: { slug: 1 }, unique: true }, { key: { firmId: 1 } }]),
                db.collection(WARRANTY_PRODUCTS).createIndexes([{ key: { brandId: 1, modelKey: 1 }, unique: true }, { key: { firmId: 1 } }]),
                db.collection(WARRANTY_BATCHES).createIndexes([{ key: { brandId: 1, _id: -1 } }, { key: { firmId: 1 } }]),
                db.collection(WARRANTY_SERIALS).createIndexes([
                    { key: { brandId: 1, serialKey: 1 }, unique: true }, { key: { brandId: 1, looseKey: 1 } }, { key: { brandId: 1, _id: -1 } },
                    { key: { batchId: 1 } }, { key: { productId: 1 } }, { key: { firmId: 1 } },
                ]),
                db.collection(WARRANTY_MISSES).createIndexes([
                    { key: { brandId: 1, serialKey: 1 }, unique: true }, { key: { firmId: 1 } }, { key: { lastAt: 1 }, expireAfterSeconds: 180 * 86_400 },
                ]),
            ]);
        })().catch((error) => {
            indexesReady.delete(key);
            throw error;
        });
        indexesReady.set(key, ready);
    }
    return ready;
}

/** Forget the index check (tests that drop the database call this). */
export function resetBrandWarrantyCaches(): void {
    indexesReady.clear();
}

async function open() {
    const { db, client } = await connectToDatabase();
    await ensureIndexes(db);
    return {
        client,
        brands: db.collection<WarrantyBrand>(WARRANTY_BRANDS),
        products: db.collection<WarrantyProduct>(WARRANTY_PRODUCTS),
        batches: db.collection<WarrantyBatch>(WARRANTY_BATCHES),
        serials: db.collection<WarrantySerial>(WARRANTY_SERIALS),
        counters: db.collection<{ _id: string; firmId: ObjectId; next: number }>(WARRANTY_COUNTERS),
        misses: db.collection<WarrantyMiss>(WARRANTY_MISSES),
    };
}

const isDuplicate = (error: unknown) => (error as { code?: number } | null)?.code === 11000;
const clean = (value: string) => value.trim().replace(/\s+/g, " ");

function wholeNumber(value: unknown, field: string, min: number, max: number): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new HttpError(`${field} must be a whole number from ${min} to ${max}.`);
    return value;
}

function requireDay(value: unknown, field: string): Date {
    const day = toUtcDay(value);
    if (!day) throw new HttpError(`${field} must be a real date.`);
    return day;
}

async function ownBrand(actor: Actor, id: unknown): Promise<WarrantyBrand> {
    const brand = await (await open()).brands.findOne({ _id: requireObjectId(id, "Brand"), firmId: actor.firmId });
    if (!brand) throw new HttpError("Brand not found.", 404);
    return brand;
}

async function ownProduct(actor: Actor, id: unknown): Promise<WarrantyProduct> {
    const product = await (await open()).products.findOne({ _id: requireObjectId(id, "Product"), firmId: actor.firmId });
    if (!product) throw new HttpError("Product not found.", 404);
    return product;
}

// ---------------------------------------------------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------------------------------------------------

export interface BrandView {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    website: string | null;
    supportPhone: string | null;
    supportEmail: string | null;
    startRule: StartRule;
    extraMonths: number;
    listed: boolean;
    products: number;
    serials: number;
}

const brandView = (brand: WarrantyBrand, products: number, serials: number): BrandView => ({
    id: String(brand._id), name: brand.name, slug: brand.slug, logoUrl: brand.logoUrl, website: brand.website, supportPhone: brand.supportPhone,
    supportEmail: brand.supportEmail, startRule: brand.startRule, extraMonths: brand.extraMonths, listed: brand.listed, products, serials,
});

async function countedBrandView(brand: WarrantyBrand): Promise<BrandView> {
    const { products, serials } = await open();
    const [p, s] = await Promise.all([products.countDocuments({ brandId: brand._id }), serials.countDocuments({ brandId: brand._id })]);
    return brandView(brand, p, s);
}

type BrandFields = Pick<WarrantyBrand, "name" | "nameKey" | "website" | "supportPhone" | "supportEmail" | "startRule" | "extraMonths" | "listed">;

/** The fields of a brand form that are present in `input`, checked. */
function brandFields(input: Record<string, unknown>): Partial<BrandFields> {
    const out: Partial<BrandFields> = {};
    if ("name" in input) {
        out.name = clean(requireString(input.name, "Brand name", 80));
        if (!/[a-z0-9]/i.test(out.name)) throw new HttpError("Brand name must contain letters or digits.");
        out.nameKey = out.name.toUpperCase();
    }
    if ("website" in input) {
        const website = optionalString(input.website, "Website", 200)?.trim();
        if (website) {
            const url = URL.canParse(website) ? new URL(website) : URL.canParse(`https://${website}`) ? new URL(`https://${website}`) : null;
            if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) throw new HttpError("Website must be a web address such as https://example.com.");
            out.website = url.toString();
        } else out.website = null;
    }
    if ("supportPhone" in input) {
        const phone = optionalString(input.supportPhone, "Support phone", 32)?.trim();
        if (phone && !isPlausiblePhone(phone)) throw new HttpError("Support phone must be a phone number of 10 to 15 digits.");
        out.supportPhone = phone || null;
    }
    if ("supportEmail" in input) {
        const email = optionalString(input.supportEmail, "Support email", 254)?.trim();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError("Support email is not an email address.");
        out.supportEmail = email || null;
    }
    if ("startRule" in input) {
        if (!START_RULES.includes(input.startRule as StartRule)) throw new HttpError("Choose when the warranty starts.");
        out.startRule = input.startRule as StartRule;
    }
    if ("extraMonths" in input) out.extraMonths = wholeNumber(input.extraMonths, "Extra months", 0, MAX_EXTRA_MONTHS);
    if ("listed" in input) {
        if (typeof input.listed !== "boolean") throw new HttpError("Shown on the public page must be yes or no.");
        out.listed = input.listed;
    }
    return out;
}

const NAME_TAKEN = "A brand with this name is already registered. If it is your brand, please contact support.";

export async function listBrands(actor: Actor): Promise<BrandView[]> {
    const rows = await (await open()).brands.find({ firmId: actor.firmId }).sort({ nameKey: 1 }).toArray();
    return Promise.all(rows.map(countedBrandView));
}

export async function createBrand(actor: Actor, input: Record<string, unknown>): Promise<BrandView> {
    const fields = brandFields({ ...input, name: input.name });
    const { brands } = await open();
    if (await brands.findOne({ nameKey: fields.nameKey }, { projection: { _id: 1 } })) throw new HttpError(NAME_TAKEN, 409);
    const base = fields.name!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    const now = new Date();
    for (let attempt = 1; attempt <= 20; attempt++) {
        const brand: WarrantyBrand = {
            _id: new ObjectId(), firmId: actor.firmId, name: fields.name!, nameKey: fields.nameKey!, slug: attempt === 1 ? base : `${base}-${attempt}`, logoUrl: null,
            website: fields.website ?? null, supportPhone: fields.supportPhone ?? null, supportEmail: fields.supportEmail ?? null,
            startRule: fields.startRule ?? DEFAULT_START_RULE, extraMonths: fields.extraMonths ?? DEFAULT_EXTRA_MONTHS, listed: fields.listed ?? true,
            createdAt: now, updatedAt: now, createdBy: actor.userId,
        };
        try {
            await brands.insertOne(brand);
            return brandView(brand, 0, 0);
        } catch (error) {
            if (!isDuplicate(error)) throw error;
            if ((error as { keyPattern?: Record<string, unknown> }).keyPattern?.nameKey) throw new HttpError(NAME_TAKEN, 409);
        }
    }
    throw new HttpError("Could not give this brand a web address. Please choose a slightly different name.", 409);
}

export async function updateBrand(actor: Actor, id: unknown, input: Record<string, unknown>): Promise<BrandView> {
    const brand = await ownBrand(actor, id);
    const fields = brandFields(input);
    if (Object.keys(fields).length === 0) throw new HttpError("Nothing to change.");
    try {
        const updated = await (await open()).brands.findOneAndUpdate({ _id: brand._id }, { $set: { ...fields, updatedAt: new Date() } }, { returnDocument: "after" });
        return countedBrandView(updated ?? brand);
    } catch (error) {
        if (isDuplicate(error)) throw new HttpError(NAME_TAKEN, 409);
        throw error;
    }
}

/** Sets the logo and answers with the address of the one it replaced, for the caller to delete. */
export async function setBrandLogo(actor: Actor, id: unknown, logoUrl: string | null): Promise<{ brand: BrandView; previous: string | null }> {
    const brand = await ownBrand(actor, id);
    await (await open()).brands.updateOne({ _id: brand._id }, { $set: { logoUrl, updatedAt: new Date() } });
    return { brand: await countedBrandView({ ...brand, logoUrl }), previous: brand.logoUrl };
}

export async function assertOwnBrand(actor: Actor, id: unknown): Promise<void> {
    await ownBrand(actor, id);
}

// ---------------------------------------------------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------------------------------------------------

export interface ProductView {
    id: string;
    name: string;
    modelNo: string;
    category: string | null;
    warrantyMonths: number;
    serials: number;
}

const productView = (product: WarrantyProduct, serials: number): ProductView => ({
    id: String(product._id), name: product.name, modelNo: product.modelNo, category: product.category, warrantyMonths: product.warrantyMonths, serials,
});

type ProductFields = Pick<WarrantyProduct, "name" | "modelNo" | "modelKey" | "category" | "warrantyMonths">;

function productFields(input: Record<string, unknown>): Partial<ProductFields> {
    const out: Partial<ProductFields> = {};
    if ("name" in input) out.name = clean(requireString(input.name, "Product name", 160));
    if ("modelNo" in input) {
        out.modelNo = clean(requireString(input.modelNo, "Model number", 80));
        out.modelKey = out.modelNo.toUpperCase();
    }
    if ("category" in input) out.category = clean(optionalString(input.category, "Category", 80) ?? "") || null;
    if ("warrantyMonths" in input) out.warrantyMonths = wholeNumber(input.warrantyMonths, "Warranty months", 0, MAX_WARRANTY_MONTHS);
    return out;
}

const MODEL_TAKEN = "This brand already has a product with this model number.";

export async function listProducts(actor: Actor, brandId: unknown): Promise<ProductView[]> {
    const brand = await ownBrand(actor, brandId);
    const { products, serials } = await open();
    const [rows, counts] = await Promise.all([
        products.find({ brandId: brand._id }).sort({ name: 1, modelKey: 1 }).toArray(),
        serials.aggregate<{ _id: ObjectId; n: number }>([{ $match: { brandId: brand._id } }, { $group: { _id: "$productId", n: { $sum: 1 } } }]).toArray(),
    ]);
    const byProduct = new Map(counts.map((row) => [String(row._id), row.n]));
    return rows.map((row) => productView(row, byProduct.get(String(row._id)) ?? 0));
}

export async function createProduct(actor: Actor, input: Record<string, unknown>): Promise<ProductView> {
    const brand = await ownBrand(actor, input.brandId);
    const fields = productFields({ ...input, name: input.name, modelNo: input.modelNo, warrantyMonths: input.warrantyMonths });
    const now = new Date();
    const product: WarrantyProduct = {
        _id: new ObjectId(), firmId: actor.firmId, brandId: brand._id, name: fields.name!, modelNo: fields.modelNo!, modelKey: fields.modelKey!,
        category: fields.category ?? null, warrantyMonths: fields.warrantyMonths!, createdAt: now, updatedAt: now, createdBy: actor.userId,
    };
    try {
        await (await open()).products.insertOne(product);
    } catch (error) {
        if (isDuplicate(error)) throw new HttpError(MODEL_TAKEN, 409);
        throw error;
    }
    return productView(product, 0);
}

/** A new warranty length applies to serials entered from now on; the ones registered keep what they were promised. */
export async function updateProduct(actor: Actor, id: unknown, input: Record<string, unknown>): Promise<ProductView> {
    const product = await ownProduct(actor, id);
    const fields = productFields(input);
    if (Object.keys(fields).length === 0) throw new HttpError("Nothing to change.");
    const { products, serials } = await open();
    try {
        const updated = await products.findOneAndUpdate({ _id: product._id }, { $set: { ...fields, updatedAt: new Date() } }, { returnDocument: "after" });
        return productView(updated ?? product, await serials.countDocuments({ productId: product._id }));
    } catch (error) {
        if (isDuplicate(error)) throw new HttpError(MODEL_TAKEN, 409);
        throw error;
    }
}

export async function deleteProduct(actor: Actor, id: unknown): Promise<void> {
    const product = await ownProduct(actor, id);
    const { products, serials, client } = await open();
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            // Touching the product makes an entry of serials for it that is being saved right now conflict with this delete.
            await products.updateOne({ _id: product._id }, { $set: { updatedAt: new Date() } }, { session });
            if (await serials.findOne({ productId: product._id }, { projection: { _id: 1 }, session })) {
                throw new HttpError("This product has serial numbers registered, so it can't be deleted. You can rename it instead.", 409);
            }
            await products.deleteOne({ _id: product._id }, { session });
        });
    } finally {
        await session.endSession();
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Entering serials
// ---------------------------------------------------------------------------------------------------------------------

export interface EntryProblem {
    serial: string;
    problem: string;
}

export interface EntryPreview {
    /** New serials that would be registered. */
    count: number;
    first: string | null;
    last: string | null;
    /** Cannot be saved as typed. */
    invalid: EntryProblem[];
    invalidCount: number;
    /** Typed more than once in this entry (kept once). */
    repeatedCount: number;
    /** Registered before, under this brand. */
    existing: string[];
    existingCount: number;
    /** The warranty they would get; the dates are for a unit without a sale date. */
    warranty: { warrantyMonths: number; startRule: StartRule; extraMonths: number; coveredThrough: string | null; extraThrough: string | null } | null;
}

export interface BatchView {
    id: string;
    productId: string;
    productName: string;
    modelNo: string;
    reference: string | null;
    manufacturedOn: string;
    warrantyMonths: number;
    startRule: StartRule;
    extraMonths: number;
    source: SerialSource;
    count: number;
    firstSerial: string;
    lastSerial: string;
    createdAt: string;
    createdByName: string;
}

interface Row {
    serial: string;
    saleDate: Date | null;
}

const batchView = (batch: WarrantyBatch, product?: Pick<WarrantyProduct, "name" | "modelNo">): BatchView => ({
    id: String(batch._id), productId: String(batch.productId), productName: product?.name ?? "", modelNo: product?.modelNo ?? "", reference: batch.reference,
    manufacturedOn: dayString(batch.manufacturedOn)!, warrantyMonths: batch.warrantyMonths, startRule: batch.startRule, extraMonths: batch.extraMonths, source: batch.source,
    count: batch.count, firstSerial: batch.firstSerial, lastSerial: batch.lastSerial, createdAt: batch.createdAt.toISOString(), createdByName: batch.createdByName,
});

const tooMany = () => new HttpError(`Enter at most ${MAX_SERIALS_PER_ENTRY.toLocaleString("en-IN")} serials at a time.`);

/** The serials of a typed list, an uploaded file or a range, as given (numbering new ones is separate). */
function enteredRows(input: Record<string, unknown>, manufacturedOn: Date, today: Date): { rows: Row[]; invalid: EntryProblem[]; repeated: number } {
    let given: { serial: unknown; saleDate?: unknown }[];
    if (input.source === "range") {
        const range = expandRange(input.from, input.to);
        if (!range.ok) throw new HttpError(range.error);
        given = range.serials.map((serial) => ({ serial }));
    } else {
        if (!Array.isArray(input.serials) || input.serials.length === 0) throw new HttpError("Enter at least one serial number.");
        if (input.serials.length > MAX_SERIALS_PER_ENTRY) throw tooMany();
        given = input.serials.map((entry) => (typeof entry === "string" ? { serial: entry } : ((entry ?? {}) as { serial: unknown; saleDate?: unknown })));
    }
    const rows: Row[] = [];
    const invalid: EntryProblem[] = [];
    const seen = new Set<string>();
    let repeated = 0;
    for (const { serial, saleDate } of given) {
        const text = typeof serial === "string" ? clean(serial) : "";
        const problem = serialProblem(text);
        if (problem) {
            invalid.push({ serial: text.slice(0, 80), problem });
            continue;
        }
        const key = serialKeyOf(text);
        if (seen.has(key)) {
            repeated++;
            continue;
        }
        seen.add(key);
        let sold: Date | null = null;
        if (saleDate !== undefined && saleDate !== null && saleDate !== "") {
            sold = toUtcDay(saleDate);
            const wrong = sold ? saleDateProblem(sold, manufacturedOn, today) : "The sale date is not a real date.";
            if (wrong) {
                invalid.push({ serial: text, problem: wrong });
                continue;
            }
        }
        rows.push({ serial: key, saleDate: sold });
    }
    return { rows, invalid, repeated };
}

interface Numbering {
    prefix: string;
    digits: number;
    quantity: number;
}

function numbering(input: Record<string, unknown>): Numbering {
    const prefix = serialKeyOf(optionalString(input.prefix, "Prefix", 40) ?? "");
    const digits = wholeNumber(input.digits, "Number of digits", 3, 12);
    const quantity = wholeNumber(input.quantity, "Quantity", 1, MAX_SERIALS_PER_ENTRY);
    if (!prefix) throw new HttpError("Enter the text the serial numbers start with, for example ZI-PS-.");
    if (/\d$/.test(prefix)) throw new HttpError("The starting text can't end in a digit, because the running number follows it. End it with a letter or a dash.");
    const problem = serialProblem(numberedSerial(prefix, 1, digits));
    if (problem) throw new HttpError(`The serial number would be ${problem}.`);
    return { prefix, digits, quantity };
}

/** The first number not used yet for this prefix: after the highest registered one, and after every number handed out before. */
async function nextNumber(brandId: ObjectId, { prefix, digits }: Numbering): Promise<number> {
    const { serials, counters } = await open();
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const [highest, counter] = await Promise.all([
        serials.find({ brandId, serialKey: { $regex: `^${escaped}\\d{${digits}}$` } }).sort({ serialKey: -1 }).limit(1).project<{ serialKey: string }>({ serialKey: 1 }).next(),
        counters.findOne({ _id: `${brandId}:${prefix}:${digits}` }),
    ]);
    return Math.max(highest ? Number(highest.serialKey.slice(prefix.length)) + 1 : 1, counter?.next ?? 1);
}

function assertRoom(start: number, { digits, quantity, prefix }: Numbering): void {
    if (start + quantity - 1 >= 10 ** digits) {
        throw new HttpError(`${quantity.toLocaleString("en-IN")} more numbers do not fit in ${digits} digits after ${prefix}: the next one is ${start}. Use more digits or another starting text.`);
    }
}

/** Hands out `quantity` numbers for good. Two people numbering at once get different ones; a failed save only leaves a gap. */
async function takeNumbers(actor: Actor, brandId: ObjectId, plan: Numbering): Promise<string[]> {
    const { counters } = await open();
    const start = await nextNumber(brandId, plan);
    assertRoom(start, plan);
    const run = () =>
        counters.findOneAndUpdate(
            { _id: `${brandId}:${plan.prefix}:${plan.digits}` },
            [{ $set: { firmId: actor.firmId, next: { $add: [{ $max: [{ $ifNull: ["$next", 1] }, start] }, plan.quantity] } } }],
            { upsert: true, returnDocument: "after" },
        );
    const doc = await run().catch((error) => {
        if (isDuplicate(error)) return run(); // two first-ever entries for this prefix at the same moment
        throw error;
    });
    const first = doc!.next - plan.quantity;
    assertRoom(first, plan);
    return Array.from({ length: plan.quantity }, (_, i) => numberedSerial(plan.prefix, first + i, plan.digits));
}

const SOURCES: readonly SerialSource[] = ["list", "range", "file", "generated"];

interface Entry {
    product: WarrantyProduct;
    brand: WarrantyBrand;
    manufacturedOn: Date;
    source: SerialSource;
    reference: string | null;
}

async function readEntry(actor: Actor, input: Record<string, unknown>, today: Date): Promise<Entry> {
    const product = await ownProduct(actor, input.productId);
    const brand = await ownBrand(actor, String(product.brandId));
    const manufacturedOn = requireDay(input.manufacturedOn, "Manufacturing date");
    const problem = manufactureDateProblem(manufacturedOn, today);
    if (problem) throw new HttpError(problem);
    if (!SOURCES.includes(input.source as SerialSource)) throw new HttpError("Choose how the serial numbers are entered.");
    return { product, brand, manufacturedOn, source: input.source as SerialSource, reference: clean(optionalString(input.reference, "Batch reference", 80) ?? "") || null };
}

async function alreadyRegistered(brandId: ObjectId, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await (await open()).serials.find({ brandId, serialKey: { $in: keys } }).project<{ serialKey: string }>({ serialKey: 1 }).toArray();
    return new Set(rows.map((row) => row.serialKey));
}

/** What saving this entry would do. Nothing is written, and no numbers are used up. */
export async function previewEntry(actor: Actor, input: Record<string, unknown>): Promise<EntryPreview> {
    const today = istDay();
    const { product, brand, manufacturedOn, source } = await readEntry(actor, input, today);
    let rows: Row[];
    let invalid: EntryProblem[] = [];
    let repeated = 0;
    if (source === "generated") {
        const plan = numbering(input);
        const start = await nextNumber(brand._id, plan);
        assertRoom(start, plan);
        rows = Array.from({ length: plan.quantity }, (_, i) => ({ serial: numberedSerial(plan.prefix, start + i, plan.digits), saleDate: null }));
    } else ({ rows, invalid, repeated } = enteredRows(input, manufacturedOn, today));

    const existing = await alreadyRegistered(brand._id, rows.map((row) => row.serial));
    const fresh = rows.filter((row) => !existing.has(row.serial));
    const terms = { warrantyMonths: product.warrantyMonths, startRule: brand.startRule, extraMonths: brand.extraMonths };
    const answer = resolveWarranty({ ...terms, manufacturedOn, saleDate: null }, today);
    return {
        count: fresh.length, first: fresh[0]?.serial ?? null, last: fresh[fresh.length - 1]?.serial ?? null,
        invalid: invalid.slice(0, LISTED), invalidCount: invalid.length, repeatedCount: repeated,
        existing: [...existing].slice(0, LISTED), existingCount: existing.size,
        warranty: fresh.length ? { ...terms, coveredThrough: dayString(answer.coveredThrough), extraThrough: dayString(answer.extraThrough) } : null,
    };
}

/**
 * Registers the serials of one entry, all or none. Serials registered before stop it (409) unless `skipExisting` is set, in which
 * case they are left exactly as they are.
 */
export async function createEntry(actor: Actor, input: Record<string, unknown>): Promise<{ batch: BatchView; skipped: number }> {
    const today = istDay();
    const { product, brand, manufacturedOn, source, reference } = await readEntry(actor, input, today);
    let rows: Row[];
    if (source === "generated") rows = (await takeNumbers(actor, brand._id, numbering(input))).map((serial) => ({ serial, saleDate: null }));
    else {
        const entered = enteredRows(input, manufacturedOn, today);
        if (entered.invalid.length > 0) {
            throw new HttpError(`${entered.invalid.length === 1 ? "One serial number" : `${entered.invalid.length} serial numbers`} can't be used. First: ${entered.invalid[0].serial || "(empty)"}: ${entered.invalid[0].problem}`);
        }
        rows = entered.rows;
    }
    const existing = await alreadyRegistered(brand._id, rows.map((row) => row.serial));
    if (existing.size > 0 && input.skipExisting !== true) {
        throw new HttpError(`${existing.size === 1 ? "One serial number is" : `${existing.size} serial numbers are`} already registered, for example ${[...existing][0]}.`, 409, {
            code: "SERIALS_EXIST", existing: [...existing].slice(0, LISTED), existingCount: existing.size,
        });
    }
    const fresh = rows.filter((row) => !existing.has(row.serial));
    if (fresh.length === 0) throw new HttpError("All of these serial numbers are already registered.", 409, { code: "SERIALS_EXIST", existingCount: existing.size });

    const now = new Date();
    const terms = { warrantyMonths: product.warrantyMonths, startRule: brand.startRule, extraMonths: brand.extraMonths };
    const batch: WarrantyBatch = {
        _id: new ObjectId(), firmId: actor.firmId, brandId: brand._id, productId: product._id, reference, manufacturedOn, ...terms, source, count: fresh.length,
        firstSerial: fresh[0].serial, lastSerial: fresh[fresh.length - 1].serial, createdAt: now, createdBy: actor.userId, createdByName: actor.name,
    };
    const docs: WarrantySerial[] = fresh.map((row) => ({
        _id: new ObjectId(), firmId: actor.firmId, brandId: brand._id, productId: product._id, batchId: batch._id, serial: row.serial, serialKey: row.serial, looseKey: looseKeyOf(row.serial),
        manufacturedOn, ...terms, saleDate: row.saleDate, status: "active", changes: [], createdAt: now, updatedAt: now,
    }));
    const { batches, serials, products, misses, client } = await open();
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            const held = await products.updateOne({ _id: product._id }, { $set: { updatedAt: now } }, { session });
            if (held.matchedCount === 0) throw new HttpError("This product has just been deleted.", 409);
            await batches.insertOne(batch, { session });
            await serials.insertMany(docs, { session });
        });
    } catch (error) {
        if (isDuplicate(error)) throw new HttpError("Someone has just registered some of these serial numbers. Check the entry again.", 409, { code: "SERIALS_EXIST" });
        throw error;
    } finally {
        await session.endSession();
    }
    // They are known now, so earlier checks of them are no longer unknown serials.
    await misses.deleteMany({ brandId: brand._id, serialKey: { $in: docs.map((doc) => doc.serialKey) } }).catch(() => undefined);
    return { batch: batchView(batch, product), skipped: existing.size };
}

export async function listBatches(actor: Actor, brandId: unknown): Promise<BatchView[]> {
    const brand = await ownBrand(actor, brandId);
    const { batches, products } = await open();
    const rows = await batches.find({ brandId: brand._id }).sort({ _id: -1 }).limit(100).toArray();
    const names = new Map((await products.find({ _id: { $in: rows.map((row) => row.productId) } }).toArray()).map((product) => [String(product._id), product]));
    return rows.map((row) => batchView(row, names.get(String(row.productId))));
}

/** The serial numbers of one entry, in order, for the Excel list. */
export async function batchSerials(actor: Actor, id: unknown): Promise<string[]> {
    const { batches, serials } = await open();
    const batch = await batches.findOne({ _id: requireObjectId(id, "Entry"), firmId: actor.firmId });
    if (!batch) throw new HttpError("Entry not found.", 404);
    const rows = await serials.find({ batchId: batch._id }).sort({ _id: 1 }).project<{ serial: string }>({ serial: 1 }).toArray();
    return rows.map((row) => row.serial);
}

/** Undoes an entry made by mistake. Refused once a unit of it is sold: a customer may be relying on it. */
export async function deleteBatch(actor: Actor, id: unknown): Promise<{ removed: number }> {
    const { batches, serials, client } = await open();
    const batch = await batches.findOne({ _id: requireObjectId(id, "Entry"), firmId: actor.firmId });
    if (!batch) throw new HttpError("Entry not found.", 404);
    const session = client.startSession();
    let removed = 0;
    try {
        await session.withTransaction(async () => {
            const sold = await serials.countDocuments({ batchId: batch._id, saleDate: { $ne: null } }, { session });
            if (sold > 0) throw new HttpError(`${sold === 1 ? "One unit" : `${sold} units`} of this entry ${sold === 1 ? "has" : "have"} a sale date, so it can't be removed.`, 409);
            removed = (await serials.deleteMany({ batchId: batch._id }, { session })).deletedCount;
            await batches.deleteOne({ _id: batch._id }, { session });
        });
    } finally {
        await session.endSession();
    }
    return { removed };
}

// ---------------------------------------------------------------------------------------------------------------------
// The register
// ---------------------------------------------------------------------------------------------------------------------

export interface AnswerView {
    status: WarrantyStatus;
    basis: "sale" | "manufacture";
    startsOn: string;
    coveredThrough: string | null;
    extraThrough: string | null;
    daysLeft: number;
}

const answerView = (answer: WarrantyAnswer): AnswerView => ({
    status: answer.status, basis: answer.basis, startsOn: dayString(answer.startsOn)!, coveredThrough: dayString(answer.coveredThrough),
    extraThrough: dayString(answer.extraThrough), daysLeft: answer.daysLeft,
});

export interface SerialView {
    id: string;
    serial: string;
    productName: string;
    modelNo: string;
    manufacturedOn: string;
    saleDate: string | null;
    blocked: boolean;
    warranty: AnswerView;
}

const serialView = (row: WarrantySerial, product: Pick<WarrantyProduct, "name" | "modelNo"> | undefined, today: Date): SerialView => ({
    id: String(row._id), serial: row.serial, productName: product?.name ?? "", modelNo: product?.modelNo ?? "", manufacturedOn: dayString(row.manufacturedOn)!,
    saleDate: dayString(row.saleDate), blocked: row.status === "blocked", warranty: answerView(resolveWarranty({ ...row, blocked: row.status === "blocked" }, today)),
});

export interface SerialPage {
    items: SerialView[];
    total: number;
    page: number;
    pageSize: number;
}

export async function listSerials(actor: Actor, query: { brandId: unknown; productId?: unknown; q?: unknown; page?: unknown }): Promise<SerialPage> {
    const brand = await ownBrand(actor, query.brandId);
    const { serials, products } = await open();
    const filter: Filter<WarrantySerial> = { brandId: brand._id };
    if (query.productId) filter.productId = requireObjectId(query.productId, "Product");
    const typed = looseKeyOf(optionalString(query.q, "Search", 80) ?? "");
    if (typed) filter.looseKey = { $regex: `^${typed}` }; // letters and digits only, so nothing to escape
    const page = Math.max(1, Math.min(10_000, Number.parseInt(String(query.page ?? "1"), 10) || 1));
    const [rows, total] = await Promise.all([
        serials.find(filter).sort(typed ? { looseKey: 1 } : { _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray(),
        serials.countDocuments(filter),
    ]);
    const names = new Map((await products.find({ _id: { $in: rows.map((row) => row.productId) } }).toArray()).map((product) => [String(product._id), product]));
    const today = istDay();
    return { items: rows.map((row) => serialView(row, names.get(String(row.productId)), today)), total, page, pageSize: PAGE_SIZE };
}

/** Sets or clears the sale date, or withdraws a serial (`blocked`) and brings it back. Every change is kept with who made it. */
export async function updateSerial(actor: Actor, id: unknown, input: Record<string, unknown>): Promise<SerialView> {
    const { serials, products } = await open();
    const row = await serials.findOne({ _id: requireObjectId(id, "Serial"), firmId: actor.firmId });
    if (!row) throw new HttpError("Serial number not found.", 404);
    const today = istDay();
    const now = new Date();
    const by = { at: now, byUserId: actor.userId, byName: actor.name };
    const note = clean(optionalString(input.note, "Reason", 300) ?? "");
    const set: Partial<WarrantySerial> = {};
    const changes: WarrantySerial["changes"] = [];
    if ("saleDate" in input) {
        const next = input.saleDate === null || input.saleDate === "" ? null : requireDay(input.saleDate, "Sale date");
        const problem = next && saleDateProblem(next, row.manufacturedOn, today);
        if (problem) throw new HttpError(problem);
        if (dayString(next) !== dayString(row.saleDate)) {
            set.saleDate = next;
            changes.push({ ...by, what: "saleDate", from: dayString(row.saleDate), to: dayString(next), ...(note ? { note } : {}) });
        }
    }
    if ("blocked" in input) {
        if (typeof input.blocked !== "boolean") throw new HttpError("Blocked must be yes or no.");
        const next = input.blocked ? "blocked" : "active";
        if (next !== row.status) {
            if (input.blocked && note.length < 3) throw new HttpError("Say why this serial number is blocked.");
            set.status = next;
            changes.push({ ...by, what: "status", from: row.status, to: next, ...(note ? { note } : {}) });
        }
    }
    let current = row;
    if (changes.length > 0) {
        // Only over the state that was read: two people editing one serial do not silently undo each other.
        const updated = await serials.findOneAndUpdate(
            { _id: row._id, updatedAt: row.updatedAt },
            { $set: { ...set, updatedAt: now }, $push: { changes: { $each: changes, $slice: -50 } } },
            { returnDocument: "after" },
        );
        if (!updated) throw new HttpError("This serial number has just been changed by someone else. Load it again.", 409);
        current = updated;
    }
    return serialView(current, (await products.findOne({ _id: current.productId })) ?? undefined, today);
}

export interface MissView {
    serial: string;
    count: number;
    lastAt: string;
}

/** Serials checked on the public page that are not registered, newest first. */
export async function listMisses(actor: Actor, brandId: unknown): Promise<MissView[]> {
    const brand = await ownBrand(actor, brandId);
    const rows = await (await open()).misses.find({ brandId: brand._id }).sort({ lastAt: -1 }).limit(100).toArray();
    return rows.map((row) => ({ serial: row.serialKey, count: row.count, lastAt: row.lastAt.toISOString() }));
}

// ---------------------------------------------------------------------------------------------------------------------
// The public page
// ---------------------------------------------------------------------------------------------------------------------

export interface PublicBrand {
    slug: string;
    name: string;
    logoUrl: string | null;
    website: string | null;
    supportPhone: string | null;
    supportEmail: string | null;
}

const publicBrand = (brand: WarrantyBrand): PublicBrand => ({
    slug: brand.slug, name: brand.name, logoUrl: brand.logoUrl, website: brand.website, supportPhone: brand.supportPhone, supportEmail: brand.supportEmail,
});

export async function listPublicBrands(): Promise<PublicBrand[]> {
    const rows = await (await open()).brands.find({ listed: true }).sort({ nameKey: 1 }).limit(500).toArray();
    const firms = new Map(rows.map((row) => [String(row.firmId), row.firmId]));
    const served = new Map(await Promise.all([...firms].map(async ([id, firmId]) => [id, await firmServed(firmId)] as const)));
    return rows.filter((row) => served.get(String(row.firmId))).map(publicBrand);
}

/** Everything the public may know about a unit. Never the firm, the batch, who bought it or when it was entered. */
export interface PublicWarranty {
    brand: PublicBrand;
    serial: string;
    product: { name: string; modelNo: string; category: string | null };
    warranty: Omit<AnswerView, "startsOn" | "coveredThrough"> & { startsOn: string | null; coveredThrough: string | null };
}

export type PublicLookup = { found: true; result: PublicWarranty } | { found: false; reason: "brand" | "serial"; brand?: PublicBrand };

export async function lookupWarranty(slug: string, typed: string): Promise<PublicLookup> {
    const { brands, serials, products, misses } = await open();
    const brand = await brands.findOne({ slug: slug.trim().toLowerCase(), listed: true });
    if (!brand || !(await firmServed(brand.firmId))) return { found: false, reason: "brand" };

    const serialKey = serialKeyOf(typed);
    let row = await serials.findOne({ brandId: brand._id, serialKey });
    if (!row) {
        // The same letters and digits with other dashes or spaces, but only when that points at one unit.
        const looseKey = looseKeyOf(typed);
        const close = looseKey.length >= 3 ? await serials.find({ brandId: brand._id, looseKey }).limit(2).toArray() : [];
        if (close.length === 1) row = close[0];
    }
    if (!row) {
        if (!serialProblem(typed)) {
            const now = new Date();
            await misses
                .updateOne({ brandId: brand._id, serialKey }, { $inc: { count: 1 }, $set: { lastAt: now }, $setOnInsert: { firmId: brand.firmId, firstAt: now } }, { upsert: true })
                .catch((error) => console.warn("[brand-warranty] could not note an unknown serial:", error instanceof Error ? error.message : error));
        }
        return { found: false, reason: "serial", brand: publicBrand(brand) };
    }
    const product = await products.findOne({ _id: row.productId });
    const answer = answerView(resolveWarranty({ ...row, blocked: row.status === "blocked" }, istDay()));
    const blocked = answer.status === "blocked";
    return {
        found: true,
        result: {
            brand: publicBrand(brand), serial: row.serial,
            product: { name: product?.name ?? "", modelNo: product?.modelNo ?? "", category: product?.category ?? null },
            warranty: { ...answer, startsOn: blocked ? null : answer.startsOn, coveredThrough: blocked ? null : answer.coveredThrough, extraThrough: blocked ? null : answer.extraThrough },
        },
    };
}
