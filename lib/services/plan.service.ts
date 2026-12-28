// lib/services/plan.service.ts
// Plan templates, per-firm overrides and their audit (docs/ARCHITECTURE.md P2.2, P2.7; docs/API.md L2).
// Rules that hold for every write in this file:
//  - the module set is validated against the dependency table before anything is saved (422 MODULE_DEPENDENCY);
//  - a firm write bumps `firms.entitlements.version`, then calls `invalidateFirm`; a template write calls `invalidateTemplates`;
//  - one firm's write only ever filters on that firm's `_id` (and its version), so it cannot change another firm;
//  - the `users` collection is never written.

import { ObjectId, type ClientSession, type Db, type Document } from "mongodb";
import { z } from "zod";
import { invalidateFirm, invalidateTemplates } from "@/lib/entitlements/cache";
import { ModuleDependencyError } from "@/lib/entitlements/errors";
import { businessTimezone, dateInZone } from "@/lib/entitlements/lifecycle";
import { getUsage } from "@/lib/entitlements/limits";
import { resolveFirm, type FirmEntitlementSource } from "@/lib/entitlements/resolver";
import { LEGACY_ADVANCED, LEGACY_BASIC, SEED_TEMPLATES, builtInTemplate, isLegacyKey, legacyKeyFor } from "@/lib/entitlements/templates";
import type { Access, FirmEntitlements, FirmPlanRef, Usage } from "@/lib/models/entitlement.model";
import type { LifecycleConfig, PlanTemplate, PlanTemplateSeed } from "@/lib/models/plan.model";
import { validateModuleSet } from "@/lib/modules/access";
import { LIMIT_KEYS, MODULE_KEYS, defaultModuleState, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import { connectToDatabase } from "@/lib/mongodb";
import { inTransaction, recordAudit, type AuditContext, type AuditDraft } from "./entitlementAudit.service";
import { PlanError, validationError } from "./planHttp";

const FIRMS = "firms";
const TEMPLATES = "planTemplates";
const MAX_ATTEMPTS = 4;
const FIRM_PROJECTION = { name: 1, type: 1, subscriptionTier: 1, subscriptionExpiryDate: 1, enableWhatsApp: 1, plan: 1, entitlements: 1 };
const NOT_A_SERVICE_CENTER = { type: { $ne: "service-center" } };

// ---------------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------------

type FirmRow = Omit<FirmEntitlementSource, "plan"> & { plan?: FirmPlanRef };

export type ModuleMap = Record<ModuleKey, boolean>;
export type LimitMap = Record<LimitKey, number | null>;

/** A firm's full values plus which items are overridden. */
export interface FirmValues {
    modules: ModuleMap;
    limits: LimitMap;
    lifecycle: LifecycleConfig;
    overrides: FirmEntitlements["overrides"];
}

export interface PlanView {
    id: string;
    key: string;
    name: string;
    description: string;
    system: boolean;
    archived: boolean;
    version: number;
    modules: ModuleMap;
    limits: LimitMap;
    lifecycle: LifecycleConfig;
}

export interface PlanListItem extends PlanView {
    firmCount: number;
    firmsWithOverrides: number;
}

export interface ImpactResult {
    firmCount: number;
    firmsAffected: number;
    firmsSkippedItems: { firmId: string; name: string; items: string[] }[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Input schemas (validated at the route boundary by the service entry points)
// ---------------------------------------------------------------------------------------------------------------------

const limitValue = z.number().int().min(0).max(1_000_000_000).nullable();
const moduleShape = Object.fromEntries(MODULE_KEYS.map((key) => [key, z.boolean()]));
const limitShape = Object.fromEntries(LIMIT_KEYS.map((key) => [key, limitValue]));
const lifecycleSchema = z.object({ graceDays: z.number().int().min(0).max(3650), readOnlyDays: z.number().int().min(0).max(3650) }).strict();
const noteSchema = z.string().trim().max(500);

const fullModules = z.object(moduleShape).strict() as unknown as z.ZodType<ModuleMap>;
const fullLimits = z.object(limitShape).strict() as unknown as z.ZodType<LimitMap>;
const partialModules = z.object(moduleShape).partial().strict() as unknown as z.ZodType<Partial<ModuleMap>>;
const partialLimits = z.object(limitShape).partial().strict() as unknown as z.ZodType<Partial<LimitMap>>;

export const createPlanSchema = z
    .object({
        key: z.string().regex(/^[a-z0-9-]{2,32}$/, "Use 2 to 32 lowercase letters, digits or dashes."),
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).optional(),
        modules: fullModules,
        limits: fullLimits,
        lifecycle: lifecycleSchema,
        note: noteSchema.optional(),
    })
    .strict();

export const updatePlanSchema = z
    .object({
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().trim().max(500).optional(),
        modules: partialModules.optional(),
        limits: partialLimits.optional(),
        lifecycle: lifecycleSchema.optional(),
        applyTo: z.enum(["new-only", "firms-on-template"]).default("new-only"),
        note: noteSchema.optional(),
    })
    .strict();

export const impactQuerySchema = z
    .object({ modules: partialModules.optional(), limits: partialLimits.optional(), lifecycle: lifecycleSchema.optional() })
    .strict();

export const firmOverrideSchema = z
    .object({
        modules: partialModules.optional(),
        limits: partialLimits.optional(),
        lifecycle: lifecycleSchema.optional(),
        clearOverrides: z
            .object({
                modules: z.array(z.enum(MODULE_KEYS as [ModuleKey, ...ModuleKey[]])).optional(),
                limits: z.array(z.enum(LIMIT_KEYS as [LimitKey, ...LimitKey[]])).optional(),
                lifecycle: z.boolean().optional(),
            })
            .strict()
            .optional(),
        note: noteSchema.optional(),
        internalNote: noteSchema.optional(),
        expectedVersion: z.number().int().min(0).optional(),
    })
    .strict();

export const applyTemplateSchema = z
    .object({ templateKey: z.string().min(1).max(64), clearOverrides: z.boolean(), note: noteSchema.optional() })
    .strict();

export function parseInput<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, data: unknown): T {
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw validationError(parsed.error);
    return parsed.data;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------------------------------

const isValidLimit = (value: unknown): value is number | null => value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0);

/** A template's full module map. A key the document lacks follows the resolver: Legacy = on (opt-in modules off), any other template = off. */
export function templateModules(template: PlanTemplateSeed): ModuleMap {
    const legacy = isLegacyKey(template.key);
    return Object.fromEntries(MODULE_KEYS.map((key) => [key, typeof template.modules[key] === "boolean" ? template.modules[key] : defaultModuleState(key, legacy)])) as ModuleMap;
}

export function templateLimits(template: PlanTemplateSeed): LimitMap {
    return Object.fromEntries(LIMIT_KEYS.map((key) => [key, isValidLimit(template.limits[key]) ? template.limits[key] : null])) as LimitMap;
}

/** On a Legacy template M18 follows the firm's own WhatsApp switch, so it is never an override (and never moves with the template). */
const isOwnSwitch = (template: PlanTemplateSeed, key: ModuleKey) => key === "whatsapp-notifications" && isLegacyKey(template.key);

const sameLifecycle = (a: LifecycleConfig, b: LifecycleConfig) => a.graceDays === b.graceDays && a.readOnlyDays === b.readOnlyDays;

/** What a template contributes to a firm. */
export function templateValues(template: PlanTemplateSeed): Omit<FirmValues, "overrides"> {
    return { modules: templateModules(template), limits: templateLimits(template), lifecycle: { ...template.lifecycle } };
}

/** Items whose value differs from the template's. */
export function diffOverrides(values: Omit<FirmValues, "overrides">, template: PlanTemplateSeed): FirmValues["overrides"] {
    const base = templateValues(template);
    return {
        modules: MODULE_KEYS.filter((key) => !isOwnSwitch(template, key) && values.modules[key] !== base.modules[key]),
        limits: LIMIT_KEYS.filter((key) => values.limits[key] !== base.limits[key]),
        lifecycle: !sameLifecycle(values.lifecycle, base.lifecycle),
    };
}

/** The values the firm has right now (effective, as the resolver reads them) and its override marks. */
export function currentFirmValues(firm: FirmRow, template: PlanTemplateSeed, now: Date = new Date()): FirmValues {
    const { entitlements } = resolveFirm(firm as FirmEntitlementSource, template, now);
    const stored = firm.entitlements;
    const lifecycle = stored && isValidLifecycle(stored.lifecycle) ? { ...stored.lifecycle } : { ...template.lifecycle };
    const values = { modules: entitlements.modules, limits: entitlements.limits, lifecycle };
    const overrides = stored
        ? {
              modules: (stored.overrides?.modules ?? []).filter((key) => MODULE_KEYS.includes(key) && !isOwnSwitch(template, key)),
              limits: (stored.overrides?.limits ?? []).filter((key) => LIMIT_KEYS.includes(key)),
              lifecycle: stored.overrides?.lifecycle === true,
          }
        : diffOverrides(values, template);
    return { ...values, overrides };
}

function isValidLifecycle(value: unknown): value is LifecycleConfig {
    const config = value as LifecycleConfig | undefined;
    return !!config && Number.isInteger(config.graceDays) && config.graceDays >= 0 && Number.isInteger(config.readOnlyDays) && config.readOnlyDays >= 0;
}

export interface ValueDiff {
    /** Items as `modules.<key>`, `limits.<key>`, `lifecycle`. */
    items: string[];
    before: Record<string, unknown>;
    after: Record<string, unknown>;
}

/** Changed items between two value sets, with their before and after values. */
export function diffValues(before: Omit<FirmValues, "overrides">, after: Omit<FirmValues, "overrides">): ValueDiff {
    const diff: ValueDiff = { items: [], before: {}, after: {} };
    const note = (item: string, was: unknown, now: unknown) => {
        diff.items.push(item);
        diff.before[item] = was;
        diff.after[item] = now;
    };
    for (const key of MODULE_KEYS) if (before.modules[key] !== after.modules[key]) note(`modules.${key}`, before.modules[key], after.modules[key]);
    for (const key of LIMIT_KEYS) if (before.limits[key] !== after.limits[key]) note(`limits.${key}`, before.limits[key], after.limits[key]);
    if (!sameLifecycle(before.lifecycle, after.lifecycle)) note("lifecycle", before.lifecycle, after.lifecycle);
    return diff;
}

export interface FirmChange {
    values: FirmValues;
    diff: ValueDiff;
    /** Overridden items the new template value would have changed (left as they are). */
    skipped: string[];
}

/**
 * The effect of a template edit on one firm: every item the firm has not overridden takes the new template value;
 * overridden items stay. If the resulting module set would break a dependency (the firm overrode a requirement),
 * the module changes are not applied to this firm and the items are marked overridden so they stay out of later edits.
 */
export function planFirmChange(current: FirmValues, oldTemplate: PlanTemplateSeed, next: Omit<FirmValues, "overrides">): FirmChange {
    const before = current;
    const keepModule = (key: ModuleKey) => before.overrides.modules.includes(key) || isOwnSwitch(oldTemplate, key);
    const keepLimit = (key: LimitKey) => before.overrides.limits.includes(key);
    const skipped: string[] = [];

    const modules = Object.fromEntries(MODULE_KEYS.map((key) => [key, keepModule(key) ? before.modules[key] : next.modules[key]])) as ModuleMap;
    const limits = Object.fromEntries(LIMIT_KEYS.map((key) => [key, keepLimit(key) ? before.limits[key] : next.limits[key]])) as LimitMap;
    const lifecycle = before.overrides.lifecycle ? before.lifecycle : next.lifecycle;

    const oldValues = templateValues(oldTemplate);
    for (const key of MODULE_KEYS) if (!isOwnSwitch(oldTemplate, key) && keepModule(key) && next.modules[key] !== oldValues.modules[key] && next.modules[key] !== before.modules[key]) skipped.push(`modules.${key}`);
    for (const key of LIMIT_KEYS) if (keepLimit(key) && next.limits[key] !== oldValues.limits[key] && next.limits[key] !== before.limits[key]) skipped.push(`limits.${key}`);
    if (before.overrides.lifecycle && !sameLifecycle(next.lifecycle, oldValues.lifecycle) && !sameLifecycle(next.lifecycle, before.lifecycle)) skipped.push("lifecycle");

    let overrides = { modules: [...before.overrides.modules], limits: [...before.overrides.limits], lifecycle: before.overrides.lifecycle };
    if (!validateModuleSet(modules).ok) {
        const refused = MODULE_KEYS.filter((key) => modules[key] !== before.modules[key]);
        for (const key of refused) {
            modules[key] = before.modules[key];
            skipped.push(`modules.${key}`);
            if (!overrides.modules.includes(key)) overrides.modules.push(key);
        }
    }
    // An override that now equals the template is no override any more.
    overrides = {
        modules: overrides.modules.filter((key) => !isOwnSwitch(oldTemplate, key) && modules[key] !== next.modules[key]),
        limits: overrides.limits.filter((key) => limits[key] !== next.limits[key]),
        lifecycle: overrides.lifecycle && !sameLifecycle(lifecycle, next.lifecycle),
    };

    const values: FirmValues = { modules, limits, lifecycle, overrides };
    return { values, diff: diffValues(before, values), skipped };
}

/** `legacy-basic` / `legacy-advanced` firms without a `plan` field, or any firm whose `plan.templateKey` matches. */
export function firmsOnTemplateFilter(key: string): Document {
    const own = { "plan.templateKey": key };
    if (key === LEGACY_ADVANCED) return { ...NOT_A_SERVICE_CENTER, $or: [own, { "plan.templateKey": { $exists: false }, subscriptionTier: "advanced" }] };
    if (key === LEGACY_BASIC) return { ...NOT_A_SERVICE_CENTER, $or: [own, { "plan.templateKey": { $exists: false }, subscriptionTier: { $ne: "advanced" } }] };
    return { ...NOT_A_SERVICE_CENTER, ...own };
}

// ---------------------------------------------------------------------------------------------------------------------
// Template access
// ---------------------------------------------------------------------------------------------------------------------

/** Seeds the built-in templates when any is missing. One count per call when they are all there: no index build, no writes. */
async function ensureSeeded(db: Db): Promise<void> {
    const present = await db.collection(TEMPLATES).countDocuments({ key: { $in: SEED_TEMPLATES.map((seed) => seed.key) } });
    if (present < SEED_TEMPLATES.length) await seedTemplates(db);
}

async function seedTemplates(db: Db): Promise<void> {
    const collection = db.collection(TEMPLATES);
    await collection.createIndex({ key: 1 }, { unique: true });
    const now = new Date();
    await collection.bulkWrite(
        SEED_TEMPLATES.map((seed) => ({
            updateOne: { filter: { key: seed.key }, update: { $setOnInsert: { ...seed, createdAt: now, updatedAt: now } }, upsert: true },
        })),
        { ordered: false },
    );
}

/** The stored template. A built-in that was never stored (Legacy before the migration) is stored on first use. */
async function findTemplate(db: Db, key: string): Promise<PlanTemplate | null> {
    const collection = db.collection<PlanTemplate>(TEMPLATES);
    const stored = await collection.findOne({ key });
    if (stored) return stored;
    if (!builtInTemplate(key)) return null;
    await seedTemplates(db);
    return collection.findOne({ key });
}

async function requireTemplateById(db: Db, id: string): Promise<PlanTemplate> {
    const template = ObjectId.isValid(id) ? await db.collection<PlanTemplate>(TEMPLATES).findOne({ _id: new ObjectId(id) }) : null;
    if (!template) throw new PlanError(404, "Plan not found.");
    return template;
}

function toPlanView(template: PlanTemplate): PlanView {
    return {
        id: template._id.toString(),
        key: template.key,
        name: template.name,
        description: template.description ?? "",
        system: template.system === true,
        archived: template.archived === true,
        version: template.version,
        modules: templateModules(template),
        limits: templateLimits(template),
        lifecycle: template.lifecycle,
    };
}

async function loadFirm(db: Db, firmId: string): Promise<FirmRow & { _id: ObjectId }> {
    const firm = ObjectId.isValid(firmId)
        ? await db.collection(FIRMS).findOne({ _id: new ObjectId(firmId), ...NOT_A_SERVICE_CENTER }, { projection: FIRM_PROJECTION })
        : null;
    if (!firm) throw new PlanError(404, "Firm not found.");
    return firm as unknown as FirmRow & { _id: ObjectId };
}

/** The template the firm currently follows (stored, else built-in Legacy). */
async function firmTemplate(db: Db, firm: FirmRow): Promise<PlanTemplate> {
    const template = await findTemplate(db, firm.plan?.templateKey ?? legacyKeyFor(firm));
    if (!template) throw new PlanError(409, "The firm's plan no longer exists.");
    return template;
}

const actorObjectId = (context: AuditContext): ObjectId | undefined => ("id" in context.actor && typeof context.actor.id === "string" && ObjectId.isValid(context.actor.id) ? new ObjectId(context.actor.id) : undefined);

function assertModulesValid(modules: ModuleMap): void {
    const result = validateModuleSet(modules);
    if (!result.ok) throw new ModuleDependencyError(result.missing, result.dependants);
}

// ---------------------------------------------------------------------------------------------------------------------
// Plans: list, create, edit, impact, archive
// ---------------------------------------------------------------------------------------------------------------------

export async function listPlans(): Promise<PlanListItem[]> {
    const { db } = await connectToDatabase();
    await ensureSeeded(db);
    const [templates, counts] = await Promise.all([
        db.collection<PlanTemplate>(TEMPLATES).find({}).sort({ system: -1, createdAt: 1 }).toArray(),
        db
            .collection(FIRMS)
            .aggregate<{ _id: string; firms: number; overridden: number }>([
                { $match: NOT_A_SERVICE_CENTER },
                {
                    $group: {
                        _id: { $ifNull: ["$plan.templateKey", { $cond: [{ $eq: ["$subscriptionTier", "advanced"] }, LEGACY_ADVANCED, LEGACY_BASIC] }] },
                        firms: { $sum: 1 },
                        overridden: {
                            $sum: {
                                $cond: [
                                    {
                                        $or: [
                                            { $gt: [{ $size: { $ifNull: ["$entitlements.overrides.modules", []] } }, 0] },
                                            { $gt: [{ $size: { $ifNull: ["$entitlements.overrides.limits", []] } }, 0] },
                                            { $eq: ["$entitlements.overrides.lifecycle", true] },
                                        ],
                                    },
                                    1,
                                    0,
                                ],
                            },
                        },
                    },
                },
            ])
            .toArray(),
    ]);
    const byKey = new Map(counts.map((row) => [row._id, row]));
    return templates.map((template) => ({
        ...toPlanView(template),
        firmCount: byKey.get(template.key)?.firms ?? 0,
        firmsWithOverrides: byKey.get(template.key)?.overridden ?? 0,
    }));
}

export async function createPlan(rawInput: unknown, context: AuditContext): Promise<PlanView> {
    const input = parseInput(createPlanSchema, rawInput);
    assertModulesValid(input.modules);
    const { db } = await connectToDatabase();
    await ensureSeeded(db);
    const now = new Date();
    const document: PlanTemplate = {
        _id: new ObjectId(),
        key: input.key,
        name: input.name,
        description: input.description ?? "",
        system: false,
        archived: false,
        modules: input.modules,
        limits: input.limits,
        lifecycle: input.lifecycle,
        version: 1,
        createdAt: now,
        updatedAt: now,
        updatedBy: actorObjectId(context),
    };
    try {
        await inTransaction(async (session) => {
            await db.collection<PlanTemplate>(TEMPLATES).insertOne(document, { session });
            await recordAudit(
                context,
                [{ action: "template.create", item: input.key, before: null, after: { name: input.name, modules: input.modules, limits: input.limits, lifecycle: input.lifecycle }, note: input.note }],
                session,
            );
        });
    } catch (err) {
        if ((err as { code?: number }).code === 11000) throw new PlanError(409, "A plan with this key already exists.");
        throw err;
    }
    invalidateTemplates();
    return toPlanView(document);
}

/** Merges the edit over the template and validates the module set. */
function mergedTemplateValues(template: PlanTemplate, edit: { modules?: Partial<ModuleMap>; limits?: Partial<LimitMap>; lifecycle?: LifecycleConfig }) {
    const merged = {
        modules: { ...templateModules(template), ...edit.modules } as ModuleMap,
        limits: { ...templateLimits(template), ...edit.limits } as LimitMap,
        lifecycle: edit.lifecycle ?? { ...template.lifecycle },
    };
    assertModulesValid(merged.modules);
    return merged;
}

interface FirmPropagation {
    firm: FirmRow & { _id: ObjectId };
    change: FirmChange;
}

async function planPropagation(db: Db, template: PlanTemplate, next: Omit<FirmValues, "overrides">): Promise<{ firmCount: number; propagation: FirmPropagation[] }> {
    const firms = (await db.collection(FIRMS).find(firmsOnTemplateFilter(template.key), { projection: FIRM_PROJECTION }).toArray()) as unknown as (FirmRow & { _id: ObjectId })[];
    const now = new Date();
    const propagation = firms.map((firm) => ({ firm, change: planFirmChange(currentFirmValues(firm, template, now), template, next) }));
    return { firmCount: firms.length, propagation };
}

/** Dry run for the confirmation dialog: nothing is written. */
export async function planImpact(planId: string, rawEdit: unknown): Promise<ImpactResult> {
    const edit = parseInput(impactQuerySchema, rawEdit);
    const { db } = await connectToDatabase();
    const template = await requireTemplateById(db, planId);
    const next = mergedTemplateValues(template, edit);
    const { firmCount, propagation } = await planPropagation(db, template, next);
    return {
        firmCount,
        firmsAffected: propagation.filter(({ change }) => change.diff.items.length > 0).length,
        firmsSkippedItems: propagation
            .filter(({ change }) => change.skipped.length > 0)
            .map(({ firm, change }) => ({ firmId: firm._id.toString(), name: firm.name ?? "", items: change.skipped })),
    };
}

export async function updatePlan(planId: string, rawInput: unknown, context: AuditContext): Promise<{ plan: PlanView; affectedFirms: number }> {
    const input = parseInput(updatePlanSchema, rawInput);
    const { db } = await connectToDatabase();
    const template = await requireTemplateById(db, planId);
    if (template.system && input.name !== undefined && input.name !== template.name) throw new PlanError(409, "System plans cannot be renamed.");
    const next = mergedTemplateValues(template, input);
    const before = templateValues(template);
    const templateDiff = diffValues(before, next);
    const nextVersion = template.version + 1;
    const updatedAt = new Date();

    const name = input.name ?? template.name;
    const description = input.description ?? template.description ?? "";
    // Template, firms and audit entries are one transaction: a conflict on any firm leaves no change and no entry.
    const outcome = await inTransaction(async (session) => {
        const result = await db.collection<PlanTemplate>(TEMPLATES).findOneAndUpdate(
            { _id: template._id, version: template.version },
            { $set: { name, description, modules: next.modules, limits: next.limits, lifecycle: next.lifecycle, version: nextVersion, updatedAt, updatedBy: actorObjectId(context) } },
            { returnDocument: "after", session },
        );
        if (!result) throw new PlanError(409, "The plan was changed by someone else. Reload and try again.");
        const drafts: AuditDraft[] = [
            {
                action: "template.update",
                item: template.key,
                before: { name: template.name, description: template.description ?? "", ...templateDiff.before },
                after: { name, description, ...templateDiff.after, applyTo: input.applyTo },
                note: input.note,
            },
        ];
        const changedFirms: ObjectId[] = [];
        if (input.applyTo === "firms-on-template") {
            await propagateToFirms(db, session, template, result, next, context, input.note, drafts, changedFirms);
        }
        await recordAudit(context, drafts, session);
        return { result, changedFirms };
    });
    invalidateTemplates();
    outcome.changedFirms.forEach((id) => invalidateFirm(id.toString()));
    return { plan: toPlanView(outcome.result), affectedFirms: outcome.changedFirms.length };
}

/** Writes the edit to each firm on the template, one firm at a time. Returns how many firms changed. */
async function propagateToFirms(
    db: Db,
    session: ClientSession,
    oldTemplate: PlanTemplate,
    updated: PlanTemplate,
    next: Omit<FirmValues, "overrides">,
    context: AuditContext,
    note: string | undefined,
    drafts: AuditDraft[],
    changedFirms: ObjectId[],
): Promise<void> {
    const ids = (await db.collection(FIRMS).find(firmsOnTemplateFilter(oldTemplate.key), { projection: { _id: 1 } }).toArray()).map((doc) => doc._id as ObjectId);
    for (const firmId of ids) {
        const written = await retrying(async () => {
            const firm = await loadFirm(db, firmId.toString());
            const change = planFirmChange(currentFirmValues(firm, oldTemplate), oldTemplate, next);
            if (change.diff.items.length === 0) return null;
            const committed = await commitFirm(db, firm, change.values, updated, context, { setPlan: true }, session);
            return committed ? change : RETRY;
        });
        if (!written) continue;
        changedFirms.push(firmId);
        drafts.push({ firmId, action: "template.propagate", item: oldTemplate.key, before: written.diff.before, after: written.diff.after, note });
    }
}

export async function setPlanArchived(planId: string, archived: boolean, context: AuditContext, note?: string): Promise<PlanView> {
    const { db } = await connectToDatabase();
    const template = await requireTemplateById(db, planId);
    if (template.system) throw new PlanError(409, "System plans cannot be archived.");
    if (template.archived === archived) return toPlanView(template);
    const updated = await inTransaction(async (session) => {
        const doc = await db
            .collection<PlanTemplate>(TEMPLATES)
            .findOneAndUpdate({ _id: template._id }, { $set: { archived, updatedAt: new Date(), updatedBy: actorObjectId(context) } }, { returnDocument: "after", session });
        if (!doc) throw new PlanError(404, "Plan not found.");
        await recordAudit(context, [{ action: "template.archive", item: template.key, before: { archived: !archived }, after: { archived }, note }], session);
        return doc;
    });
    invalidateTemplates();
    return toPlanView(updated);
}

// ---------------------------------------------------------------------------------------------------------------------
// Firm entitlements: read, override, apply template
// ---------------------------------------------------------------------------------------------------------------------

const RETRY = Symbol("retry");

async function retrying<T>(attempt: () => Promise<T | typeof RETRY>): Promise<T> {
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const result = await attempt();
        if (result !== RETRY) return result;
    }
    throw new PlanError(409, "The firm was changed by someone else. Reload and try again.");
}

/**
 * Writes the firm's materialized entitlements, bumping `version`. The filter carries the version that was read, so a
 * concurrent writer makes this return false and the caller re-reads. Mirrors M18 to `enableWhatsApp` and the Legacy
 * kind to `subscriptionTier` (rollback safety, ARCHITECTURE P2.2.1). Touches only this firm's document.
 */
async function commitFirm(
    db: Db,
    firm: FirmRow & { _id: ObjectId },
    values: FirmValues,
    template: PlanTemplateSeed & { _id: ObjectId },
    context: AuditContext,
    options: { setPlan: boolean },
    session: ClientSession,
): Promise<boolean> {
    const previous = firm.entitlements?.version ?? 0;
    const now = new Date();
    const set: Document = {
        entitlements: { ...values, version: previous + 1, updatedAt: now, updatedBy: actorObjectId(context) },
        enableWhatsApp: values.modules["whatsapp-notifications"],
    };
    if (options.setPlan || !firm.plan) {
        set.plan = { templateId: template._id, templateKey: template.key, templateVersion: template.version, appliedAt: now, appliedBy: actorObjectId(context) };
        if (isLegacyKey(template.key)) set.subscriptionTier = template.key === LEGACY_ADVANCED ? "advanced" : "basic";
    }
    const filter: Document = firm.entitlements ? { _id: firm._id, "entitlements.version": previous } : { _id: firm._id, entitlements: { $exists: false } };
    const result = await db.collection(FIRMS).updateOne(filter, { $set: set }, { session });
    return result.matchedCount === 1;
}

export interface FirmEntitlementsView {
    firmId: string;
    plan: { templateId: string; templateKey: string; name: string; templateVersion: number };
    modules: ModuleMap;
    limits: LimitMap;
    lifecycle: LifecycleConfig;
    overrides: FirmValues["overrides"];
    templateValues: { modules: Partial<ModuleMap>; limits: Partial<LimitMap>; lifecycle?: LifecycleConfig };
    usage: Usage[];
    access: Access;
    version: number;
}

async function buildFirmView(db: Db, firm: FirmRow & { _id: ObjectId }, now: Date = new Date()): Promise<FirmEntitlementsView> {
    const template = await firmTemplate(db, firm);
    const values = currentFirmValues(firm, template, now);
    const base = templateValues(template);
    const { entitlements } = resolveFirm(firm as FirmEntitlementSource, template, now);
    return {
        firmId: firm._id.toString(),
        plan: { templateId: template._id.toString(), templateKey: template.key, name: template.name, templateVersion: firm.plan?.templateVersion ?? template.version },
        modules: values.modules,
        limits: values.limits,
        lifecycle: values.lifecycle,
        overrides: values.overrides,
        templateValues: {
            modules: Object.fromEntries(values.overrides.modules.map((key) => [key, base.modules[key]])),
            limits: Object.fromEntries(values.overrides.limits.map((key) => [key, base.limits[key]])),
            ...(values.overrides.lifecycle ? { lifecycle: base.lifecycle } : {}),
        },
        usage: await getUsage(firm._id.toString(), now),
        access: entitlements.access,
        version: firm.entitlements?.version ?? 0,
    };
}

export async function getFirmEntitlements(firmId: string): Promise<FirmEntitlementsView> {
    const { db } = await connectToDatabase();
    return buildFirmView(db, await loadFirm(db, firmId));
}

/** Applies the body over `current` and returns the next values (clearOverrides last). */
function applyOverrideBody(current: FirmValues, template: PlanTemplateSeed, body: z.infer<typeof firmOverrideSchema>): FirmValues {
    const base = templateValues(template);
    const modules = { ...current.modules, ...body.modules } as ModuleMap;
    const limits = { ...current.limits, ...body.limits } as LimitMap;
    let lifecycle = body.lifecycle ? { ...body.lifecycle } : current.lifecycle;
    const clear = body.clearOverrides ?? {};
    for (const key of clear.modules ?? []) if (!isOwnSwitch(template, key)) modules[key] = base.modules[key];
    for (const key of clear.limits ?? []) limits[key] = base.limits[key];
    if (clear.lifecycle) lifecycle = { ...base.lifecycle };

    const touchedModules = new Set([...Object.keys(body.modules ?? {}), ...(clear.modules ?? [])] as ModuleKey[]);
    const touchedLimits = new Set([...Object.keys(body.limits ?? {}), ...(clear.limits ?? [])] as LimitKey[]);
    const overrides = {
        modules: MODULE_KEYS.filter((key) => !isOwnSwitch(template, key) && (touchedModules.has(key) ? modules[key] !== base.modules[key] : current.overrides.modules.includes(key))),
        limits: LIMIT_KEYS.filter((key) => (touchedLimits.has(key) ? limits[key] !== base.limits[key] : current.overrides.limits.includes(key))),
        lifecycle: body.lifecycle || clear.lifecycle ? !sameLifecycle(lifecycle, base.lifecycle) : current.overrides.lifecycle,
    };
    return { modules, limits, lifecycle, overrides };
}

/** One audit draft per changed item (`module.set`, `limit.set`, `lifecycle.set`). */
function itemDrafts(firmId: ObjectId, diff: ValueDiff, note?: string, internalNote?: string): AuditDraft[] {
    return diff.items.map((item) => ({
        firmId,
        action: item.startsWith("modules.") ? "module.set" : item.startsWith("limits.") ? "limit.set" : "lifecycle.set",
        item: item === "lifecycle" ? item : item.slice(item.indexOf(".") + 1),
        before: diff.before[item],
        after: diff.after[item],
        note,
        internalNote,
    }));
}

export async function setFirmOverrides(firmId: string, rawBody: unknown, context: AuditContext): Promise<FirmEntitlementsView> {
    const body = parseInput(firmOverrideSchema, rawBody);
    if (!body.modules && !body.limits && !body.lifecycle && !body.clearOverrides) {
        throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { body: "Nothing to change." } });
    }
    const { db } = await connectToDatabase();
    await ensureSeeded(db);
    await ensureSeeded(db);
    await inTransaction(async (session) => {
      const drafts = await retrying(async () => {
        const firm = await loadFirm(db, firmId);
        const version = firm.entitlements?.version ?? 0;
        if (body.expectedVersion !== undefined && body.expectedVersion !== version) {
            throw new PlanError(409, "This firm was changed by someone else. Reload and try again.", { currentVersion: version });
        }
        const template = await firmTemplate(db, firm);
        const current = currentFirmValues(firm, template);
        const next = applyOverrideBody(current, template, body);
        assertModulesValid(next.modules);
        const committed = await commitFirm(db, firm, next, template, context, { setPlan: false }, session);
        return committed ? itemDrafts(firm._id, diffValues(current, next), body.note, body.internalNote) : RETRY;
      });
      await recordAudit(context, drafts, session);
    });
    invalidateFirm(firmId);
    return getFirmEntitlements(firmId);
}

export async function applyTemplateToFirm(firmId: string, rawBody: unknown, context: AuditContext): Promise<FirmEntitlementsView> {
    const body = parseInput(applyTemplateSchema, rawBody);
    const { db } = await connectToDatabase();
    const target = await findTemplate(db, body.templateKey);
    if (!target) throw new PlanError(404, "Plan not found.");
    if (target.archived) throw new PlanError(422, "This plan is archived and cannot be applied.");

    await ensureSeeded(db);
    await inTransaction(async (session) => {
      const draft = await retrying(async () => {
        const firm = await loadFirm(db, firmId);
        const oldTemplate = await firmTemplate(db, firm);
        const current = currentFirmValues(firm, oldTemplate);
        const next = applyTemplateValues(current, target, firm, body.clearOverrides);
        assertModulesValid(next.modules);
        const committed = await commitFirm(db, firm, next, target, context, { setPlan: true }, session);
        if (!committed) return RETRY;
        const diff = diffValues(current, next);
        return {
            firmId: firm._id,
            action: "template.apply",
            item: target.key,
            before: { template: oldTemplate.key, ...diff.before },
            after: { template: target.key, clearOverrides: body.clearOverrides, ...diff.after },
            note: body.note,
        } satisfies AuditDraft;
      });
      await recordAudit(context, [draft], session);
    });
    invalidateFirm(firmId);
    return getFirmEntitlements(firmId);
}

/**
 * Values after switching to `target`. With `clearOverrides` the firm takes the template as is, except that a Legacy
 * template keeps the firm's own WhatsApp switch (that is what Legacy means for M18). Without it, overridden items stay.
 */
function applyTemplateValues(current: FirmValues, target: PlanTemplateSeed, firm: FirmRow, clearOverrides: boolean): FirmValues {
    const base = templateValues(target);
    if (clearOverrides && isLegacyKey(target.key)) base.modules["whatsapp-notifications"] = firm.enableWhatsApp === true;
    const values = clearOverrides
        ? base
        : {
              modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, current.overrides.modules.includes(key) ? current.modules[key] : base.modules[key]])) as ModuleMap,
              limits: Object.fromEntries(LIMIT_KEYS.map((key) => [key, current.overrides.limits.includes(key) ? current.limits[key] : base.limits[key]])) as LimitMap,
              lifecycle: current.overrides.lifecycle ? current.lifecycle : base.lifecycle,
          };
    return { ...values, overrides: diffOverrides(values, target) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Firm list decoration (GET /api/master-admin/firms)
// ---------------------------------------------------------------------------------------------------------------------

export interface FirmPlanSummary {
    plan: { templateKey: string; name: string };
    modulesOn: number;
    modulesTotal: number;
    overridden: boolean;
    access: Access;
    limitAlerts: number;
}

/** Plan name, template, modules-on count, override marker, access state and this period's limit alerts per firm id. */
export async function summarizeFirms(firmIds: string[], now: Date = new Date()): Promise<Map<string, FirmPlanSummary>> {
    const summaries = new Map<string, FirmPlanSummary>();
    const objectIds = firmIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    if (objectIds.length === 0) return summaries;
    const { db } = await connectToDatabase();
    const period = dateInZone(now, businessTimezone()).slice(0, 7);
    const [firms, stored, alerts] = await Promise.all([
        db.collection(FIRMS).find({ _id: { $in: objectIds } }, { projection: FIRM_PROJECTION }).toArray(),
        db.collection<PlanTemplate>(TEMPLATES).find({}).toArray(),
        db.collection("usageAlerts").aggregate<{ _id: ObjectId; count: number }>([{ $match: { firmId: { $in: objectIds }, period: { $in: [period, "all"] }, threshold: { $in: [80, 100] } } }, { $group: { _id: "$firmId", count: { $sum: 1 } } }]).toArray(),
    ]);
    const templates = new Map<string, PlanTemplateSeed>(stored.map((template) => [template.key, template]));
    const alertCounts = new Map(alerts.map((row) => [String(row._id), row.count]));
    for (const doc of firms) {
        const firm = doc as unknown as FirmRow & { _id: ObjectId };
        const key = firm.plan?.templateKey ?? legacyKeyFor(firm);
        const template = templates.get(key) ?? builtInTemplate(key) ?? builtInTemplate(LEGACY_BASIC)!;
        const { entitlements } = resolveFirm(firm as FirmEntitlementSource, template, now);
        summaries.set(firm._id.toString(), {
            plan: { templateKey: template.key, name: template.name },
            modulesOn: MODULE_KEYS.filter((module) => entitlements.modules[module]).length,
            modulesTotal: MODULE_KEYS.length,
            overridden: entitlements.plan?.overridden === true,
            access: entitlements.access,
            limitAlerts: alertCounts.get(firm._id.toString()) ?? 0,
        });
    }
    return summaries;
}
