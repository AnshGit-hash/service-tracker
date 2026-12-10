// components/master-admin/logic.ts
// Pure logic for the master-admin plan screens: dependency prompts, override markers, old -> new diffs,
// save patches, limit parsing and CSV. No React, no fetch. Module rules come from lib/modules (not duplicated).

import {
  LIMITS,
  LIMIT_KEYS,
  MODULES,
  MODULE_KEYS,
  enforceDependencies,
  isModuleKey,
  isRequirementMet,
  validateModuleSet,
  type Requirement,
} from "@/lib/modules";
import type {
  AuditEntry,
  PlanApplyTo,
  PlanInput,
  PlanUpdateInput,
  DependencyErrorBody,
  EntitlementsPatch,
  FirmEntitlements,
  LimitKey,
  LimitMap,
  Lifecycle,
  ModuleFlagMap,
  ModuleKey,
  UsageRow,
} from "./types";

// ---------------------------------------------------------------- groups

export const MODULE_GROUPS: { id: string; name: string; modules: ModuleKey[] }[] = [
  { id: "repairs", name: "Repairs and service", modules: ["service-requests", "customer-portal", "public-tracking", "service-centers", "transport-challans", "serial-anchors"] },
  { id: "field", name: "Field work", modules: ["on-site", "engineers", "branches", "installation"] },
  { id: "inventory", name: "Products and stock", modules: ["products", "companies", "stock", "contacts"] },
  { id: "money", name: "Billing and reports", modules: ["reports", "tally-billing"] },
  { id: "comms", name: "Messaging and access", modules: ["whatsapp-notifications", "mobile-app"] },
  { id: "team", name: "Team and records", modules: ["employees", "deleted-logs"] },
];

export const moduleName = (key: string): string => (isModuleKey(key) ? MODULES[key].name : key);
export const limitLabel = (key: string): string => (key in LIMITS ? LIMITS[key as LimitKey].label : key);

export function countOn(modules: Partial<Record<string, boolean>>): number {
  return MODULE_KEYS.filter((k) => modules[k] === true).length;
}

/** "Service Centers" or "On-Site Service or Installation". */
export function requirementText(req: Requirement): string {
  return typeof req === "string" ? moduleName(req) : req.anyOf.map(moduleName).join(" or ");
}

/** "Needs: A, B" line for a module, "" when it needs nothing. */
export function needsLine(key: ModuleKey): string {
  const reqs = MODULES[key].requires;
  return reqs.length ? `Needs: ${reqs.map(requirementText).join(", ")}` : "";
}

// ---------------------------------------------------------------- dependency prompts

export interface DependencyPrompt {
  kind: "enable" | "disable";
  module: ModuleKey;
  /** The other modules that are switched with it (never includes `module`). */
  others: ModuleKey[];
  /** The module set after the user accepts. */
  result: ModuleFlagMap;
}

function withFlag(modules: ModuleFlagMap, key: ModuleKey, on: boolean): ModuleFlagMap {
  return { ...modules, [key]: on };
}

/** The first module of a requirement that can satisfy it (anyOf picks its first listed option). */
function pickForRequirement(req: Requirement): ModuleKey {
  return typeof req === "string" ? req : req.anyOf[0];
}

/** Turn ON everything the given modules need, transitively, until the set validates. */
export function closeOverRequirements(modules: ModuleFlagMap): { result: ModuleFlagMap; added: ModuleKey[] } {
  const result = { ...modules };
  const added: ModuleKey[] = [];
  for (let guard = 0; guard < 50; guard++) {
    const { missing } = validateModuleSet(result);
    if (missing.length === 0) break;
    for (const m of missing) {
      if (isRequirementMet(result, m.requires)) continue;
      const pick = pickForRequirement(m.requires);
      result[pick] = true;
      added.push(pick);
    }
  }
  return { result, added: [...new Set(added)] };
}

/**
 * What happens when the user flips one switch. Returns the new set and, when other modules must change with
 * it, the prompt to show (title/body text are built by the caller from `kind`, `module`, `others`).
 */
export function planToggle(
  modules: ModuleFlagMap,
  key: ModuleKey,
  on: boolean,
): { result: ModuleFlagMap; prompt: DependencyPrompt | null } {
  if (modules[key] === on) return { result: modules, prompt: null };
  if (on) {
    const { result, added } = closeOverRequirements(withFlag(modules, key, true));
    const others = added.filter((k) => k !== key && !modules[k]);
    return { result, prompt: others.length ? { kind: "enable", module: key, others, result } : null };
  }
  const before = new Set(enforceDependencies(modules).disabled);
  const after = enforceDependencies(withFlag(modules, key, false));
  const others = after.disabled.filter((k) => k !== key && !before.has(k) && modules[k]);
  return { result: after.modules, prompt: others.length ? { kind: "disable", module: key, others, result: after.modules } : null };
}

function asKeys(value: unknown): ModuleKey[] {
  if (typeof value === "string") return isModuleKey(value) ? [value] : [];
  if (Array.isArray(value)) return value.filter(isModuleKey);
  if (value && typeof value === "object" && Array.isArray((value as { anyOf?: unknown }).anyOf)) {
    const first = ((value as { anyOf: unknown[] }).anyOf).find(isModuleKey);
    return first ? [first] : [];
  }
  return [];
}

export interface ServerDependencyPrompt {
  /** "Enable required": modules to switch on. */
  enable: ModuleKey[];
  /** "Turn these off too": modules to switch off. */
  disable: ModuleKey[];
  lines: string[];
}

/** Builds the prompt from a 422 MODULE_DEPENDENCY body. Accepts the API.md shape and the registry shape. */
export function dependencyErrorToPrompt(body: Pick<DependencyErrorBody, "missing" | "dependants">): ServerDependencyPrompt {
  const enable = new Set<ModuleKey>();
  const disable = new Set<ModuleKey>();
  const lines: string[] = [];
  for (const m of body.missing ?? []) {
    const needs = asKeys(m.requires);
    needs.forEach((k) => enable.add(k));
    if (needs.length) lines.push(`${moduleName(m.module)} needs ${needs.map(moduleName).join(", ")}.`);
  }
  for (const d of body.dependants ?? []) {
    const by = asKeys(d.requiredBy ?? d.dependants);
    by.forEach((k) => disable.add(k));
    if (by.length && d.module) lines.push(`${by.map(moduleName).join(", ")} need${by.length === 1 ? "s" : ""} ${moduleName(d.module)}.`);
  }
  return { enable: [...enable], disable: [...disable], lines };
}

/** Applies "Enable required" or "Turn these off too" to a draft, then re-closes so the result validates. */
export function applyServerPrompt(modules: ModuleFlagMap, prompt: ServerDependencyPrompt, choice: "enable" | "disable"): ModuleFlagMap {
  const next = { ...modules };
  if (choice === "enable") {
    prompt.enable.forEach((k) => (next[k] = true));
    return closeOverRequirements(next).result;
  }
  prompt.disable.forEach((k) => (next[k] = false));
  return enforceDependencies(next).modules;
}

// ---------------------------------------------------------------- overrides

export interface TemplateBase {
  modules: ModuleFlagMap;
  limits: LimitMap;
  lifecycle: Lifecycle;
}

/** The firm's template values, rebuilt from the firm's current values plus `templateValues` of overridden items. */
export function templateBaseOf(ent: FirmEntitlements, templateLifecycle?: Lifecycle): TemplateBase {
  const modules = { ...ent.modules };
  for (const k of ent.overrides.modules) if (ent.templateValues.modules && k in ent.templateValues.modules) modules[k] = ent.templateValues.modules[k]!;
  const limits = { ...ent.limits };
  for (const k of ent.overrides.limits) if (ent.templateValues.limits && k in ent.templateValues.limits) limits[k] = ent.templateValues.limits[k] ?? null;
  const lifecycle = ent.overrides.lifecycle ? (ent.templateValues.lifecycle ?? templateLifecycle ?? ent.lifecycle) : ent.lifecycle;
  return { modules, limits, lifecycle };
}

export interface OverrideSet {
  modules: ModuleKey[];
  limits: LimitKey[];
  lifecycle: boolean;
  count: number;
}

/** Items of the draft that differ from the template ("Differs from plan"). */
export function overrideMarkers(draft: TemplateBase, base: TemplateBase): OverrideSet {
  const modules = MODULE_KEYS.filter((k) => draft.modules[k] !== base.modules[k]);
  const limits = LIMIT_KEYS.filter((k) => draft.limits[k] !== base.limits[k]);
  const lifecycle = !sameLifecycle(draft.lifecycle, base.lifecycle);
  return { modules, limits, lifecycle, count: modules.length + limits.length + (lifecycle ? 1 : 0) };
}

export const sameLifecycle = (a: Lifecycle, b: Lifecycle) => a.graceDays === b.graceDays && a.readOnlyDays === b.readOnlyDays;

/** "Matches Pro exactly." / "3 items differ from Pro." */
export function overrideSummary(planName: string, count: number): string {
  return count === 0 ? `Matches ${planName} exactly.` : `${count} ${count === 1 ? "item differs" : "items differ"} from ${planName}.`;
}

// ---------------------------------------------------------------- limits

export const formatLimitValue = (key: LimitKey, v: number | null): string =>
  v === null ? "Unlimited" : key === "storageGb" ? `${v} GB` : String(v);

/** Whole number >= 0 -> that number, blank/"unlimited" -> null; anything else -> undefined (invalid). */
export function parseLimitInput(raw: string): number | null | undefined {
  const t = raw.trim().toLowerCase();
  if (t === "" || t === "unlimited") return null;
  if (!/^\d{1,9}$/.test(t)) return undefined;
  return Number(t);
}

export interface OverLimit {
  resource: LimitKey;
  used: number;
  limit: number;
}

/** Limits that the new values put below current use. Unlimited never warns. */
export function overLimitWarnings(limits: LimitMap, usage: UsageRow[]): OverLimit[] {
  const out: OverLimit[] = [];
  for (const u of usage) {
    const limit = limits[u.resource];
    if (limit !== null && limit !== undefined && u.used > limit) out.push({ resource: u.resource, used: u.used, limit });
  }
  return out;
}

export function overLimitText(w: OverLimit): string {
  return `${limitLabel(w.resource)} (${w.used} used, limit ${w.limit})`;
}

/** Usage as a percentage, clamped for the bar; null when unlimited. */
export function usagePercent(used: number, limit: number | null): number | null {
  if (limit === null) return null;
  if (limit === 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

export type UsageLevel = "ok" | "warn" | "full";
export function usageLevel(used: number, limit: number | null): UsageLevel {
  const p = usagePercent(used, limit);
  if (p === null) return "ok";
  if (used >= (limit ?? 0) && limit !== 0) return "full";
  if (limit === 0 && used > 0) return "full";
  return p >= 80 ? "warn" : "ok";
}

// ---------------------------------------------------------------- diff (old -> new)

export interface DiffItem {
  id: string;
  kind: "plan" | "module" | "limit" | "lifecycle" | "expiry";
  label: string;
  from: string;
  to: string;
}

interface Snapshot {
  templateKey?: string;
  templateName?: string;
  modules: ModuleFlagMap;
  limits: LimitMap;
  lifecycle: Lifecycle;
}

const onOff = (v: boolean) => (v ? "On" : "Off");

/** Every difference between two snapshots, in the order the confirm dialog lists them. */
export function diffSnapshots(before: Snapshot, after: Snapshot): DiffItem[] {
  const out: DiffItem[] = [];
  if (before.templateKey !== undefined && after.templateKey !== undefined && before.templateKey !== after.templateKey) {
    out.push({ id: "plan", kind: "plan", label: "Plan", from: before.templateName ?? before.templateKey, to: after.templateName ?? after.templateKey });
  }
  for (const k of MODULE_KEYS) {
    if (before.modules[k] !== after.modules[k]) out.push({ id: `m:${k}`, kind: "module", label: moduleName(k), from: onOff(before.modules[k]), to: onOff(after.modules[k]) });
  }
  for (const k of LIMIT_KEYS) {
    if (before.limits[k] !== after.limits[k]) {
      out.push({ id: `l:${k}`, kind: "limit", label: `${limitLabel(k)} limit`, from: formatLimitValue(k, before.limits[k]), to: formatLimitValue(k, after.limits[k]) });
    }
  }
  if (before.lifecycle.graceDays !== after.lifecycle.graceDays) {
    out.push({ id: "lc:grace", kind: "lifecycle", label: "Grace days", from: String(before.lifecycle.graceDays), to: String(after.lifecycle.graceDays) });
  }
  if (before.lifecycle.readOnlyDays !== after.lifecycle.readOnlyDays) {
    out.push({ id: "lc:ro", kind: "lifecycle", label: "Read-only days", from: String(before.lifecycle.readOnlyDays), to: String(after.lifecycle.readOnlyDays) });
  }
  return out;
}

/**
 * The body of PUT .../entitlements for a draft. Only items that differ from what the server holds are sent.
 * An item that now equals the template and is currently overridden is sent as `clearOverrides` instead of a value.
 * Returns null when nothing needs sending.
 */
export function buildEntitlementsPatch(
  current: FirmEntitlements,
  draft: { modules: ModuleFlagMap; limits: LimitMap; lifecycle: Lifecycle },
  base: TemplateBase,
  extras: { note?: string; internalNote?: string } = {},
): EntitlementsPatch | null {
  const patch: EntitlementsPatch = {};
  const clear: NonNullable<EntitlementsPatch["clearOverrides"]> = {};

  for (const k of MODULE_KEYS) {
    if (draft.modules[k] === current.modules[k]) continue;
    if (draft.modules[k] === base.modules[k] && current.overrides.modules.includes(k)) (clear.modules ??= []).push(k);
    else (patch.modules ??= {})[k] = draft.modules[k];
  }
  for (const k of LIMIT_KEYS) {
    if (draft.limits[k] === current.limits[k]) continue;
    if (draft.limits[k] === base.limits[k] && current.overrides.limits.includes(k)) (clear.limits ??= []).push(k);
    else (patch.limits ??= {})[k] = draft.limits[k];
  }
  if (!sameLifecycle(draft.lifecycle, current.lifecycle)) {
    if (sameLifecycle(draft.lifecycle, base.lifecycle) && current.overrides.lifecycle) clear.lifecycle = true;
    else patch.lifecycle = draft.lifecycle;
  }
  if (clear.modules || clear.limits || clear.lifecycle) patch.clearOverrides = clear;
  if (!patch.modules && !patch.limits && !patch.lifecycle && !patch.clearOverrides) return null;
  if (extras.note?.trim()) patch.note = extras.note.trim();
  if (extras.internalNote?.trim()) patch.internalNote = extras.internalNote.trim();
  patch.expectedVersion = current.version;
  return patch;
}

// ---------------------------------------------------------------- plans

export const PLAN_KEY_PATTERN = /^[a-z0-9-]{2,32}$/;

export function slugifyPlanKey(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
}

export function planImpactText(firmCount: number, withOverrides: number): { newOnly: string; update: string } {
  const plural = (n: number) => `${n} ${n === 1 ? "firm" : "firms"}`;
  return {
    newOnly: firmCount ? `The ${plural(firmCount)} already on this plan stay as they are.` : "No firm is on this plan yet.",
    update: firmCount
      ? `${plural(firmCount)} will change${withOverrides ? `; ${plural(withOverrides)} with overrides keep their overridden items` : ""}.`
      : "No firm is on this plan yet.",
  };
}

/** Plan-to-plan diff (old plan editor values -> new). */
export const diffPlans = (before: TemplateBase, after: TemplateBase): DiffItem[] => diffSnapshots(before, after);

// ---------------------------------------------------------------- renewal

/** Dates for the renewal preview: only users from legacyExpiryDeactivation may be reactivated, none pre-checked. */
export function reactivationIds(selected: Record<string, boolean>, allowed: string[]): string[] {
  const ok = new Set(allowed);
  return Object.entries(selected).filter(([id, on]) => on && ok.has(id)).map(([id]) => id);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: string) => DATE_RE.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

// ---------------------------------------------------------------- audit

/** Labels for every backend `AuditAction` (lib/services/entitlementAudit.service.ts); a drift test checks the list. */
const ACTION_LABELS: Record<string, string> = {
  "module.set": "Feature changed",
  "limit.set": "Limit changed",
  "lifecycle.set": "Grace and read-only days changed",
  "template.apply": "Plan applied",
  "template.create": "Plan created",
  "template.update": "Plan edited",
  "template.archive": "Plan archived or restored",
  "template.propagate": "Plan edit reached this firm",
  "expiry.set": "End date changed",
  "users.reactivate": "Staff switched back on",
  "license.issue": "License issued",
  "license.reissue": "License reissued",
  "license.revoke": "License revoked",
  "license.install": "License installed",
  "recovery.issue": "Recovery token issued",
  "recovery.redeem": "Recovery token used",
  "tamper.detected": "Tampering detected",
  "migration.legacy": "Moved to Legacy plan",
  "provider.set": "Support contact changed",
};

export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

/** "Raj" or "System (migration)". */
export function actorName(actor: AuditEntry["actor"]): string {
  if (actor.role !== "system" && actor.id !== null) return actor.name;
  const kind = actor.name.replace(/^system:/, "");
  return `System (${kind})`;
}

function displayValue(item: string | undefined, v: unknown, action?: string): string {
  if (v === null || v === undefined) return action === "limit.set" || (item && item in LIMITS && action !== "module.set") ? "Unlimited" : "-";
  if (typeof v === "boolean") return onOff(v);
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k.replace(/^(modules|limits)\./, "")}: ${typeof x === "object" && x !== null ? JSON.stringify(x) : String(x)}`).join(", ");
  return String(v);
}

/** One readable line per audit entry: "Employees limit 5 -> 10", "Tally Billing Off -> On", "End date 2026-03-14 -> 2027-03-14". */
export function describeAuditChange(e: AuditEntry): string {
  const key = e.item;
  switch (e.action) {
    case "limit.set": return `${limitLabel(key)} limit ${displayValue(key, e.before, e.action)} -> ${displayValue(key, e.after, e.action)}`;
    case "module.set": return `${moduleName(key)} ${displayValue(key, e.before, e.action)} -> ${displayValue(key, e.after, e.action)}`;
    case "lifecycle.set": {
      const b = e.before as Partial<Lifecycle> | null, a = e.after as Partial<Lifecycle> | null;
      return `Grace and read-only days ${b ? `${b.graceDays} + ${b.readOnlyDays}` : "-"} -> ${a ? `${a.graceDays} + ${a.readOnlyDays}` : "-"}`;
    }
    case "expiry.set": return `End date ${displayValue(key, e.before)} -> ${displayValue(key, e.after)}`;
    case "template.apply": {
      const to = (e.after as { template?: string } | null)?.template ?? key;
      const from = (e.before as { template?: string } | null)?.template;
      return `Plan ${from ?? "-"} -> ${to}`;
    }
    case "provider.set": return `Support contact ${displayValue(key, e.before)} -> ${displayValue(key, e.after)}`;
    case "template.create": case "template.update": case "template.archive": case "template.propagate":
      return `${auditActionLabel(e.action)}: ${key}`;
    default: return key ? `${auditActionLabel(e.action)}: ${key}` : auditActionLabel(e.action);
  }
}

/** Spreadsheet formula guard: a cell that starts with = + - @ is quoted, as the server does. */
function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Same format as the server CSV (CRLF; columns at,firm,actor,action,item,before,after,note,internalNote). Used by the fixtures. */
export function auditToCsv(items: AuditEntry[]): string {
  const rows = items.map((e) => [e.at, e.firmName ?? "", e.actor.name, e.action, e.item, e.before, e.after, e.note, e.internalNote].map(csvCell).join(","));
  return ["at,firm,actor,action,item,before,after,note,internalNote", ...rows].join("\r\n") + "\r\n";
}

export function describeAccessState(state: string): string {
  return state === "readOnly" ? "Read-only" : state === "grace" ? "Grace period" : state === "blocked" ? "Blocked" : "Active";
}

// ---------------------------------------------------------------- access preview (client side; the server decides)

export function addDaysIso(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Today in India (business timezone) as YYYY-MM-DD. */
export function todayIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Same rule as the server lifecycle: active through the expiry day, then grace, read-only, blocked. */
export function previewAccess(expiresOn: string | null | undefined, cfg: Lifecycle, today: string = todayIst()): import("./types").AccessInfo {
  if (!expiresOn) return { state: "active" };
  const graceEndsOn = addDaysIso(expiresOn, cfg.graceDays);
  const readOnlyEndsOn = addDaysIso(graceEndsOn, cfg.readOnlyDays);
  const state = today <= expiresOn ? "active" : today <= graceEndsOn ? "grace" : today <= readOnlyEndsOn ? "readOnly" : "blocked";
  return { state, expiresOn, graceEndsOn, readOnlyEndsOn };
}

export function formatDay(iso?: string): string {
  if (!iso) return "-";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
}

/** One sentence under the state track (DESIGN 5.2). */
export function accessMessage(a: import("./types").AccessInfo): string {
  switch (a.state) {
    case "active": return a.expiresOn ? `Everything works. The plan ends on ${formatDay(a.expiresOn)}.` : "Everything works. No end date is set.";
    case "grace": return `The plan ended on ${formatDay(a.expiresOn)}. Everything still works until ${formatDay(a.graceEndsOn)}. Admins see a banner every day.`;
    case "readOnly": return `The firm can view and export only. Creating or changing anything is refused until ${formatDay(a.readOnlyEndsOn)}, then sign-in is blocked.`;
    case "blocked": return `Sign-in has been refused since ${formatDay(a.readOnlyEndsOn ? addDaysIso(a.readOnlyEndsOn, 1) : a.expiresOn)}. All data is kept and comes back when you set a new date.`;
  }
}

export function providerValid(p: { name: string; email: string; phone: string }): string | null {
  const name = p.name.trim();
  if (name.length < 1 || name.length > 80) return "Name must be 1 to 80 characters.";
  if (!p.email.trim() && !p.phone.trim()) return "Enter an email, a phone number, or both.";
  if (p.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim())) return "That email does not look right.";
  return null;
}

// ---------------------------------------------------------------- request bodies (checked against the backend schemas by the contract test)


export function buildPlanCreateBody(f: { key: string; name: string; description: string; modules: ModuleFlagMap; limits: LimitMap; lifecycle: Lifecycle; note?: string }): PlanInput & { note?: string } {
  return { key: f.key, name: f.name.trim(), ...(f.description.trim() ? { description: f.description.trim() } : {}), modules: f.modules, limits: f.limits, lifecycle: f.lifecycle, ...(f.note?.trim() ? { note: f.note.trim() } : {}) };
}

/** Only touched parts are sent; an unchanged section is omitted. */
export function buildPlanUpdateBody(f: {
  nameChanged: boolean; descChanged: boolean; name: string; description: string; changes: DiffItem[];
  modules: ModuleFlagMap; limits: LimitMap; lifecycle: Lifecycle; applyTo: PlanApplyTo; note?: string;
}): PlanUpdateInput {
  return {
    ...(f.nameChanged ? { name: f.name.trim() } : {}),
    ...(f.descChanged ? { description: f.description.trim() } : {}),
    ...(f.changes.some((c) => c.kind === "module") ? { modules: f.modules } : {}),
    ...(f.changes.some((c) => c.kind === "limit") ? { limits: f.limits } : {}),
    ...(f.changes.some((c) => c.kind === "lifecycle") ? { lifecycle: f.lifecycle } : {}),
    applyTo: f.applyTo,
    ...(f.note?.trim() ? { note: f.note.trim() } : {}),
  };
}

/** Message when switching plan succeeded (call 1) but the tweaks on top of it failed (call 2). */
export const PLAN_APPLIED_TWEAKS_FAILED =
  "The plan change was applied, but your other changes were not saved. The screen has been reloaded; make them again.";
