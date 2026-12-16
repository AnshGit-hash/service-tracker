// components/master-admin/api.ts
// The ONE module the master-admin screens call. Each method is the typed L2 endpoint of docs/API.md.
//
// Always the real endpoints. (Fixture mode was removed: the in-memory stand-in lives in tests/lic/unit/master-admin-fixtures.ts
// and is only used by the contract test.)

import { MasterAdminApiError } from "./errors";
import type {
  AuditEntry, AuditQuery, EntitlementsPatch, FirmAccess, FirmEntitlements, FirmSummary, LimitAlert, ModuleFlagMap,
  LimitMap, PlanImpact, PlanInput, PlanTemplate, PlanUpdateInput, ProviderContact, ProviderSetting, RenewalInput, ServiceCenterUser, TallySettingsInput,
} from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
  });
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  let body: { error?: string; code?: string } = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  throw new MasterAdminApiError(res.status, body.code, body.error ?? `Request failed (${res.status})`, body);
}
const send = <T>(method: string, path: string, body?: unknown) => request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

/** Older servers omit the L2 firm fields: default them to Legacy "everything on". */
export function normalizeFirm(raw: Partial<FirmSummary> & { id: string; name: string }): FirmSummary {
  const tier = raw.subscriptionTier ?? "basic";
  const expiry = raw.subscriptionExpiryDate ? String(raw.subscriptionExpiryDate).slice(0, 10) : undefined;
  return {
    ...raw,
    subscriptionTier: tier,
    subscriptionStatus: raw.subscriptionStatus ?? "active",
    plan: raw.plan ?? { templateKey: tier === "advanced" ? "legacy-advanced" : "legacy-basic", name: tier === "advanced" ? "Legacy (Advanced)" : "Legacy (Basic)" },
    modulesOn: raw.modulesOn ?? 20,
    modulesTotal: raw.modulesTotal ?? 20,
    overridden: raw.overridden ?? false,
    access: raw.access ?? { state: "active", expiresOn: expiry },
    limitAlerts: raw.limitAlerts ?? 0,
  };
}

function qs(q: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  Object.entries(q).forEach(([k, v]) => v !== undefined && v !== "" && p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : "";
}

const base = "/api/master-admin";

const real = {
  listFirms: async (): Promise<FirmSummary[]> => (await request<FirmSummary[]>(`${base}/firms`)).map(normalizeFirm),
  listPlans: async () => (await request<{ plans: PlanTemplate[] }>(`${base}/plans`)).plans,
  createPlan: async (input: PlanInput) => (await send<{ plan: PlanTemplate }>("POST", `${base}/plans`, input)).plan,
  updatePlan: (id: string, input: PlanUpdateInput) => send<{ plan: PlanTemplate; affectedFirms: number }>("PUT", `${base}/plans/${id}`, input),
  /** `modules`, `limits` and `lifecycle` are JSON objects in the query string (app/api/master-admin/plans/[id]/impact). */
  planImpact: (id: string, change: { modules?: ModuleFlagMap; limits?: LimitMap }) =>
    request<PlanImpact>(`${base}/plans/${id}/impact${qs({ modules: change.modules && JSON.stringify(change.modules), limits: change.limits && JSON.stringify(change.limits) })}`),
  setPlanArchived: async (id: string, archived: boolean) => (await send<{ plan: PlanTemplate }>("POST", `${base}/plans/${id}/${archived ? "archive" : "unarchive"}`)).plan,
  getEntitlements: (firmId: string) => request<FirmEntitlements>(`${base}/firms/${firmId}/entitlements`),
  putEntitlements: (firmId: string, patch: EntitlementsPatch) => send<FirmEntitlements>("PUT", `${base}/firms/${firmId}/entitlements`, patch),
  applyTemplate: (firmId: string, body: { templateKey: string; clearOverrides: boolean; note?: string }) =>
    send<FirmEntitlements>("POST", `${base}/firms/${firmId}/entitlements/apply-template`, body),
  getAccess: (firmId: string) => request<FirmAccess>(`${base}/firms/${firmId}/access`),
  putAccess: (firmId: string, input: RenewalInput) => send<{ access: FirmAccess["access"]; reactivated: number }>("PUT", `${base}/firms/${firmId}/access`, input),
  listServiceCenterUsers: async (id: string) => (await request<{ users: ServiceCenterUser[] }>(`${base}/service-centers/${id}/users`)).users,
  reactivateServiceCenterUsers: (id: string, input: { reactivateUserIds: string[]; note?: string }) => send<{ reactivated: number }>("PUT", `${base}/service-centers/${id}/users`, input),
  audit: (q: AuditQuery) => request<{ items: AuditEntry[]; nextCursor: string | null }>(`${base}/audit${qs({ ...q, format: "json" })}`),
  limitAlerts: async (unreadOnly: boolean) => request<{ items: LimitAlert[] }>(`${base}/limit-alerts${qs({ unreadOnly: unreadOnly ? "true" : undefined })}`),
  markAlertsRead: () => send<{ updated: number }>("POST", `${base}/limit-alerts/read-all`),
  getProvider: () => request<ProviderSetting>(`${base}/settings/provider`),
  putProvider: (p: ProviderContact) => send<{ provider: ProviderContact; updatedAt: string }>("PUT", `${base}/settings/provider`, p),
};


export const masterAdminApi = {
  ...real,
  /** CSV text of the audit log for the same filters (server CSV). */
  async auditCsv(q: AuditQuery): Promise<string> {
    const res = await fetch(`${base}/audit${qs({ ...q, limit: undefined, cursor: undefined, format: "csv" })}`);
    if (!res.ok) throw new MasterAdminApiError(res.status, undefined, "Could not export the audit log.");
    return res.text();
  },
  /** Tally collections stay a firm setting; saved through the legacy adapter (API.md L2). */
  async saveTallySettings(firmId: string, input: TallySettingsInput): Promise<void> {
    await send("PUT", `${base}/firms/${firmId}/subscription`, input); // only the collections: the adapter leaves omitted fields alone
  },
} as typeof real & { auditCsv(q: AuditQuery): Promise<string>; saveTallySettings(firmId: string, input: TallySettingsInput): Promise<void> };

export function downloadText(filename: string, text: string, mime = "text/csv;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
