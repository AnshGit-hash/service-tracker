// lib/entitlements/resolver.ts
// Effective entitlements of a firm (docs/ARCHITECTURE.md P2.2.2-P2.2.3). SaaS: from the firm document and its plan template.
// Single-firm: ONLY from the verified license in memory (P2.10); the database copy is ignored and a mismatch is reported as
// `tamper.detected`. The SaaS path does not depend on any single-firm code.

import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { Access, EffectiveEntitlements, FirmEntitlements, FirmPlanRef } from "@/lib/models/entitlement.model";
import type { LifecycleConfig, LimitValues, ModuleValues, PlanTemplateSeed } from "@/lib/models/plan.model";
import { edition } from "@/lib/edition";
import { reportTamper } from "@/lib/license/tamper";
import { licenseState, problemPhase, type LicenseState } from "@/lib/license/state";
import { enforceDependencies } from "@/lib/modules/access";
import { LIMIT_KEYS, MODULE_KEYS, REGISTRY_VERSION, defaultModuleState, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import { firmCache, templateCache } from "./cache";
import { logEntitlementError } from "./fail-open";
import { lifecycle } from "./lifecycle";
import { allModules, builtInTemplate, isLegacyKey, legacyKeyFor, LEGACY_BASIC } from "./templates";

/** The firm fields the resolver reads (the projection of the cached query). */
export interface FirmEntitlementSource {
    _id: ObjectId;
    name?: string;
    type?: "distributor" | "service-center";
    subscriptionTier?: "basic" | "advanced";
    subscriptionExpiryDate?: Date | null;
    enableWhatsApp?: boolean;
    plan?: Pick<FirmPlanRef, "templateKey">;
    entitlements?: FirmEntitlements;
}

const INSTALL_FIRM_KEY = "__install_firm__";

const FIRM_PROJECTION = { name: 1, type: 1, subscriptionTier: 1, subscriptionExpiryDate: 1, enableWhatsApp: 1, plan: 1, entitlements: 1 };

const ALL_UNLIMITED = Object.fromEntries(LIMIT_KEYS.map((key) => [key, null])) as Record<LimitKey, number | null>;

const isValidLimit = (value: unknown): value is number | null => value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0);

function isValidLifecycle(value: unknown): value is LifecycleConfig {
    const config = value as LifecycleConfig | undefined;
    return !!config && Number.isInteger(config.graceDays) && config.graceDays >= 0 && Number.isInteger(config.readOnlyDays) && config.readOnlyDays >= 0;
}

/** Service-center organisations are free tenants: no plan, no modules, no expiry (Founder decision 2026-12-10). */
function serviceCenterEntitlements(firm: FirmEntitlementSource): EffectiveEntitlements {
    return {
        edition: "saas",
        firmId: firm._id.toString(),
        version: `0.${REGISTRY_VERSION}`,
        source: "plan",
        modules: allModules(false),
        limits: { ...ALL_UNLIMITED },
        access: { state: "active" },
        setupNeeded: [],
        branding: brandingOf(firm),
    };
}

function brandingOf(firm: FirmEntitlementSource) {
    return { firmName: firm.name ?? "", logoUrl: null, poweredBy: true };
}

/** Stored value, else the template's, else the registry default (Legacy: on, except an opt-in module; any other template: off). */
function resolveModules(firm: FirmEntitlementSource, template: PlanTemplateSeed): Record<ModuleKey, boolean> {
    const stored: ModuleValues = firm.entitlements?.modules ?? {};
    const legacy = isLegacyKey(template.key);
    return Object.fromEntries(
        MODULE_KEYS.map((key) => {
            if (typeof stored[key] === "boolean") return [key, stored[key]];
            // Before the migration writes anything, M18 is the firm's own WhatsApp switch (missing = off, as the web shows today).
            if (legacy && key === "whatsapp-notifications") return [key, firm.enableWhatsApp === true];
            return [key, typeof template.modules[key] === "boolean" ? template.modules[key] : defaultModuleState(key, legacy)];
        }),
    ) as Record<ModuleKey, boolean>;
}

/** Stored value (`null` = unlimited), else the template's, else unlimited. Invalid stored numbers are ignored. */
function resolveLimits(firm: FirmEntitlementSource, template: PlanTemplateSeed): Record<LimitKey, number | null> {
    const stored: LimitValues = firm.entitlements?.limits ?? {};
    return Object.fromEntries(
        LIMIT_KEYS.map((key) => {
            if (key in stored && isValidLimit(stored[key])) return [key, stored[key]];
            const fromTemplate = template.limits[key];
            return [key, isValidLimit(fromTemplate) ? fromTemplate : null];
        }),
    ) as Record<LimitKey, number | null>;
}

function resolveLifecycle(firm: FirmEntitlementSource, template: PlanTemplateSeed): LifecycleConfig {
    const stored = firm.entitlements?.lifecycle;
    return isValidLifecycle(stored) ? stored : template.lifecycle;
}

function isOverridden(firm: FirmEntitlementSource): boolean {
    const overrides = firm.entitlements?.overrides;
    return !!overrides && (overrides.modules?.length > 0 || overrides.limits?.length > 0 || overrides.lifecycle === true);
}

export interface Resolution {
    entitlements: EffectiveEntitlements;
    /** Modules the dependency defence switched off (an inconsistent stored set). Empty normally. */
    disabledByDependency: ModuleKey[];
}

/** Pure resolution of one firm document against its template. */
export function resolveFirm(firm: FirmEntitlementSource, template: PlanTemplateSeed, now: Date): Resolution {
    if (firm.type === "service-center") return { entitlements: serviceCenterEntitlements(firm), disabledByDependency: [] };
    const { modules, disabled } = enforceDependencies(resolveModules(firm, template));
    const access: Access = lifecycle(firm.subscriptionExpiryDate, resolveLifecycle(firm, template), now);
    return {
        disabledByDependency: disabled,
        entitlements: {
            edition: "saas",
            firmId: firm._id.toString(),
            version: `${firm.entitlements?.version ?? 0}.${REGISTRY_VERSION}`,
            source: firm.entitlements ? "plan" : "legacy-default",
            plan: { templateKey: template.key, name: template.name, overridden: isOverridden(firm) },
            modules,
            limits: resolveLimits(firm, template),
            access,
            setupNeeded: [],
            branding: brandingOf(firm),
        },
    };
}

async function loadFirm(firmId: string): Promise<FirmEntitlementSource> {
    const cached = firmCache.get(firmId);
    if (cached) return cached;
    if (!ObjectId.isValid(firmId)) throw new Error("Firm not found.");
    const { db } = await connectToDatabase();
    const firm = await db.collection<FirmEntitlementSource>("firms").findOne({ _id: new ObjectId(firmId) }, { projection: FIRM_PROJECTION });
    if (!firm) throw new Error("Firm not found.");
    firmCache.set(firmId, firm);
    return firm;
}

/** `planTemplates` document for the key, else the built-in one (so Legacy works before the migration), else Legacy Basic. */
async function loadTemplate(key: string): Promise<PlanTemplateSeed> {
    const cached = templateCache.get(key);
    if (cached) return cached;
    const { db } = await connectToDatabase();
    const stored = await db.collection<PlanTemplateSeed>("planTemplates").findOne({ key });
    const template = stored ?? builtInTemplate(key) ?? builtInTemplate(LEGACY_BASIC)!;
    templateCache.set(key, template);
    return template;
}

const loggedInconsistent = new Map<string, string>();

/** `entitlement.inconsistent` is logged once a day per firm. */
function logInconsistentOnce(firmId: string, disabled: ModuleKey[], now: Date): void {
    const day = now.toISOString().slice(0, 10);
    if (disabled.length === 0 || loggedInconsistent.get(firmId) === day) return;
    loggedInconsistent.set(firmId, day);
    console.warn(`[entitlements] entitlement.inconsistent firm=${firmId} disabled=${disabled.join(",")}`);
}

/**
 * The effective entitlements of a firm, as every check reads them. The firm and its template are cached for 30 s;
 * the access state is always computed from the cached dates and `now`, so it can never lag past a boundary.
 * Throws "Firm not found." for an unknown firm.
 */
export async function getEntitlements(firmId: string, now: Date = new Date()): Promise<EffectiveEntitlements> {
    if (edition() === "single-firm") return getSingleFirmEntitlements(firmId, now);
    const firm = await loadFirm(firmId);
    const template = await loadTemplate(firm.plan?.templateKey ?? legacyKeyFor(firm));
    const { entitlements, disabledByDependency } = resolveFirm(firm, template, now);
    logInconsistentOnce(firmId, disabledByDependency, now);
    return entitlements;
}

// ---- single-firm: the license is the only source (P2.2.3, P2.10) ---------------------------------------------------------

const NONE_LICENSED = Object.fromEntries(LIMIT_KEYS.map((key) => [key, 0])) as Record<LimitKey, number | null>;

export interface SingleFirmResolution {
    entitlements: EffectiveEntitlements;
    /** What the firm document claims that the license does not (`module:x`, `limit:x`, `expiry`). Ignored; reported as tamper. */
    tamper: { entitlements: string[]; expiry: string[] };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What the database says that the license does not say. Never throws: a malformed `entitlements` field (a number, a string,
 * an array, a bad `limits`) is itself reported as tamper and otherwise ignored (review C2).
 */
function databaseDifferences(firm: FirmEntitlementSource, modules: Record<ModuleKey, boolean>, limits: Record<LimitKey, number | null>) {
    const raw: unknown = firm.entitlements;
    const entitlements: string[] = [];
    if (raw !== undefined && raw !== null) {
        if (!isPlainObject(raw)) entitlements.push("entitlements:malformed");
        else {
            const storedModules = raw.modules;
            const storedLimits = raw.limits;
            if (storedModules !== undefined && !isPlainObject(storedModules)) entitlements.push("modules:malformed");
            if (storedLimits !== undefined && !isPlainObject(storedLimits)) entitlements.push("limits:malformed");
            if (isPlainObject(storedModules)) {
                entitlements.push(...MODULE_KEYS.filter((key) => typeof storedModules[key] === "boolean" && storedModules[key] !== modules[key]).map((key) => `module:${key}`));
            }
            if (isPlainObject(storedLimits)) {
                entitlements.push(...LIMIT_KEYS.filter((key) => key in storedLimits && isValidLimit(storedLimits[key]) && storedLimits[key] !== limits[key]).map((key) => `limit:${key}`));
            }
        }
    }
    return { entitlements, expiry: firm.subscriptionExpiryDate ? ["expiry"] : [] };
}

/**
 * Pure: entitlements of the install's firm from the in-memory license state. No license (missing, invalid, still loading)
 * means nothing is licensed and access is blocked. A wrong-domain or revoked license keeps its entitlements through the
 * `warnDays` window and is blocked after it (P2.10.5). No lifecycle: a lifetime license does not expire (US-008).
 */
export function resolveSingleFirm(firm: FirmEntitlementSource, state: LicenseState, now: Date): SingleFirmResolution {
    const branding = (poweredBy: boolean) => ({ firmName: firm.name ?? "", logoUrl: null, poweredBy });
    if (state.kind !== "active") {
        return {
            tamper: { entitlements: [], expiry: [] },
            entitlements: {
                edition: "single-firm",
                firmId: firm._id.toString(),
                version: `0.${REGISTRY_VERSION}`,
                source: "license",
                modules: allModules(false),
                limits: { ...NONE_LICENSED },
                access: { state: "blocked" },
                setupNeeded: [],
                branding: branding(true),
            },
        };
    }
    const { payload } = state.license;
    const { modules } = enforceDependencies(Object.fromEntries(state.license.modules.map((key) => [key, true])));
    const limits = { ...state.license.limits };
    const phase = problemPhase(state.problem, state.problemSince, payload.warnDays, now);
    const problem = state.problem ? { code: state.problem.code, ...(phase.phase !== "ok" ? { lockoutOn: phase.lockoutOn.toISOString().slice(0, 10) } : {}) } : undefined;
    return {
        tamper: databaseDifferences(firm, modules, limits),
        entitlements: {
            edition: "single-firm",
            firmId: firm._id.toString(),
            version: `${payload.seq}.${REGISTRY_VERSION}`,
            source: "license",
            modules,
            limits,
            access: { state: phase.phase === "locked" ? "blocked" : "active" },
            setupNeeded: [],
            license: { lid: payload.lid, seq: payload.seq, updatesUntil: payload.updatesUntil, whiteLabel: payload.whiteLabel, ...(problem ? { problem } : {}) },
            branding: branding(!payload.whiteLabel),
        },
    };
}

/** The install's firm id: `installState.setup.firmId`, else (a damaged document) the oldest non-service-center firm. */
async function installFirmId(): Promise<string | null> {
    const cached = firmCache.get(INSTALL_FIRM_KEY);
    if (cached) return cached._id.toString();
    const { db } = await connectToDatabase();
    const doc = await db.collection("installState").findOne({ _id: "install" as never }, { projection: { "setup.firmId": 1 } });
    const stored = (doc as { setup?: { firmId?: unknown } } | null)?.setup?.firmId;
    let id: ObjectId | null = stored instanceof ObjectId ? stored : null;
    if (!id) {
        const oldest = await db.collection("firms").find({ type: { $ne: "service-center" } }, { projection: { _id: 1 } }).sort({ _id: 1 }).limit(1).next();
        id = oldest?._id ?? null;
    }
    if (!id) return null;
    firmCache.set(INSTALL_FIRM_KEY, { _id: id });
    return id.toString();
}

/** Nothing licensed, access blocked: what every failure and every firm that is not the install's gets (fail closed). */
export function closedEntitlements(firmId: string, name = ""): EffectiveEntitlements {
    const id = ObjectId.isValid(firmId) ? new ObjectId(firmId) : new ObjectId("000000000000000000000000");
    return resolveSingleFirm({ _id: id, name }, { kind: "pending" }, new Date()).entitlements;
}

async function resolveInstallFirm(firmId: string, now: Date): Promise<EffectiveEntitlements> {
    if ((await installFirmId()) !== firmId) {
        // M2: the license belongs to the install's one firm. Any other firm document gets nothing.
        await reportTamper(firmId, "firm", ["firm:not-the-install-firm"], now);
        return closedEntitlements(firmId);
    }
    const firm = await loadFirm(firmId).catch((error: unknown) => {
        if (error instanceof Error && error.message === "Firm not found.") return null;
        throw error;
    });
    // A missing firm document is not "no checks": it means blocked.
    if (!firm) return closedEntitlements(firmId);
    const { entitlements, tamper } = resolveSingleFirm(firm, licenseState(), now);
    await reportTamper(firmId, "entitlements", tamper.entitlements, now);
    await reportTamper(firmId, "expiry", tamper.expiry, now);
    return entitlements;
}

/** Single-firm never throws and never opens on an error: any failure means blocked, and is logged (review C2). */
async function getSingleFirmEntitlements(firmId: string, now: Date): Promise<EffectiveEntitlements> {
    try {
        if (!ObjectId.isValid(firmId)) return closedEntitlements(firmId);
        return await resolveInstallFirm(firmId, now);
    } catch (error) {
        logEntitlementError("resolver(single-firm)", error, `firm=${firmId}`);
        return closedEntitlements(firmId);
    }
}
