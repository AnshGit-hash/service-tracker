// components/master-admin/licenses/api.ts
// The ONE module the license issuer screens call (docs/API.md L3). A contract change touches only this file.
// Errors are MasterAdminApiError with `.status`, `.code` and `.body` (REDUCTION_NOT_CONFIRMED carries `body.reduced`).

import { MasterAdminApiError } from "../errors";
import type { IssueBody, IssueResult, LicenseDetail, LicenseListItem, ReissueBody, Reduction, Summary } from "./types";

const base = "/api/master-admin/licenses";

async function request<T>(path: string, init?: RequestInit, as: "json" | "text" = "json"): Promise<T> {
  const res = await fetch(path, { ...init, cache: "no-store", headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  if (res.ok) return (as === "text" ? await res.text() : await res.json()) as T;
  let body: { error?: string; code?: string } = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  throw new MasterAdminApiError(res.status, body.code, body.error ?? `Request failed (${res.status})`, body);
}
const post = <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: body === undefined ? "{}" : JSON.stringify(body) });

export const licenseAdminApi = {
  list: async () => (await request<{ items: LicenseListItem[] }>(base)).items,
  get: (lid: string) => request<LicenseDetail>(`${base}/${encodeURIComponent(lid)}`),
  /** 200 { summary } with lid null. Signs and stores nothing; needs no signing key. */
  preview: async (body: IssueBody) => (await post<{ summary: Summary }>(`${base}?preview=true`, body)).summary,
  issue: (body: IssueBody, password: string) => post<IssueResult>(base, { ...body, password }),
  reissue: (lid: string, body: ReissueBody, password: string) => post<IssueResult>(`${base}/${encodeURIComponent(lid)}/reissue`, { ...body, password }),
  revoke: (lid: string, note?: string) => post<{ status: "revoked" }>(`${base}/${encodeURIComponent(lid)}/revoke`, note ? { note } : {}),
  recoveryToken: (lid: string, body: { verifiedHow: string; password: string; domain?: string }) =>
    post<{ token: string; expiresAt: string }>(`${base}/${encodeURIComponent(lid)}/recovery-token`, body),
  /** text/plain license file of one version (default: current). */
  download: (lid: string, seq?: number) => request<string>(`${base}/${encodeURIComponent(lid)}/download${seq ? `?seq=${seq}` : ""}`, undefined, "text"),
};

export const downloadName = (lid: string, seq: number) => `smartcare-license-${lid}-v${seq}.txt`;

export const isSigningKeyMissing = (e: unknown): boolean => e instanceof MasterAdminApiError && e.status === 503 && e.code === "SIGNING_KEY_MISSING";
export const isReductionNotConfirmed = (e: unknown): e is MasterAdminApiError => e instanceof MasterAdminApiError && e.status === 409 && e.code === "REDUCTION_NOT_CONFIRMED";
export function reductionsOf(e: MasterAdminApiError): Reduction[] {
  const r = (e.body as { reduced?: unknown } | undefined)?.reduced;
  return Array.isArray(r) ? (r as Reduction[]) : [];
}
