// components/license/api.ts
// THE ONE PLACE the license screens call the server (docs/API.md L4). A contract change touches only this file.
// Session auth is the httpOnly cookie, so same-origin fetches need no header. Setup calls add X-Setup-Code.

export interface ApiOk<T> { ok: true; status: number; data: T }
export interface ApiFail { ok: false; status: number; code?: string; reason?: string; error?: string; body: Record<string, unknown> }
export type ApiResult<T> = ApiOk<T> | ApiFail;

/* ---- shapes (API.md L4, copied, nothing added) ---- */
export interface InstanceInfo {
  edition: "saas" | "single-firm"; firmName: string; logoUrl: string | null; poweredBy: boolean;
  publicUrl: string; setupComplete: boolean; appVersion: string;
  /** Customer sign-up is licensed (M2). Absent on an older server: treat as unknown. */
  customerSignup?: boolean;
  contact?: { email?: string; phone?: string; address?: string };
  licenseProblem?: { code: string } | null;
  provider?: unknown;
  /** false: the provider contact was read from the stored license without a signature check. */
  providerVerified?: boolean;
  instanceCert?: string;
  apiVersion?: number;
}
export type StepKey = "license" | "domain" | "owner" | "firm" | "integrations" | "health";
export interface SetupState { setupComplete: false; steps: Record<StepKey, "done" | "todo">; appPublicUrl: string }
export interface SetupLicense {
  lid: string; seq: number; firmLegalName: string; domains: string[];
  modules: Record<string, boolean>; limits: Record<string, number | null>; updatesUntil: string; whiteLabel: boolean;
}
export interface HealthCheck { name: string; ok: boolean; detail: string }
export interface LicenseLimit { resource: string; limit: number | null; used: number; percent: number | null }
export interface LicenseView {
  lid: string; seq: number; issuedAt: string; firmLegalName: string; domains: string[];
  modules: Record<string, boolean>; limits: LicenseLimit[]; updatesUntil: string; updatesActive: boolean;
  whiteLabel: boolean; appVersion: string; version?: string; featureLine?: string | null; problem: { code?: string; since?: string | null; phase?: "warning" | "locked"; lockoutOn?: string | null; [k: string]: unknown } | null; tamperEvents: number;
  /** Server clock looks wrong (informational, nothing locks). */
  clock?: { suspect: boolean; reason?: "BEHIND_LAST_SEEN" | "BEFORE_ISSUED" } | null;
  /** ISO time the license-host warning started (requests came from an address the license does not name), or null. */
  hostProblemSince?: string | null;
  /** The owner sign-in was reset by a recovery token at `at`. */
  recoveryNotice?: { at: string; lid: string } | null;
  /** The license's warning window in days (null with no valid license). The lock date is `hostProblemSince` + this; the web falls back to 7. */
  warnDays?: number | null;
  /** Not in L4: read defensively, never required. */
  provider?: unknown;
}
export interface WhatsAppInput {
  phoneNumberId: string; accessToken: string; businessAccountId: string; appSecret: string; verifyToken: string;
}
export interface EmailInput { host: string; port: number; secure: boolean; user: string; password: string; from: string }

async function call<T>(path: string, init: RequestInit = {}, setupCode?: string): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (setupCode) headers.set("X-Setup-Code", setupCode);
  if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  try {
    const res = await fetch(path, { ...init, headers, cache: "no-store", credentials: "same-origin" });
    let body: Record<string, unknown> = {};
    try {
      const j = await res.json();
      if (j && typeof j === "object") body = j as Record<string, unknown>;
    } catch { /* empty or non-JSON body */ }
    if (res.ok) return { ok: true, status: res.status, data: body as T };
    return {
      ok: false, status: res.status, body,
      code: typeof body.code === "string" ? body.code : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      error: typeof body.error === "string" ? body.error : undefined,
    };
  } catch {
    return { ok: false, status: 0, body: {}, error: "Could not reach the server. Check your connection and try again." };
  }
}
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

/* ---- public ---- */
export const getInstance = () => call<InstanceInfo>("/api/instance");

/** `mustChangePassword` is only ever sent as true: left out, the owner keeps the password chosen here. */
export interface OwnerInput { name: string; email: string; phone: string; password: string; mustChangePassword?: true }
export function ownerSetupBody(f: { name: string; email: string; phone: string; password: string }, mustChangePassword: boolean): OwnerInput {
  return { name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim(), password: f.password, ...(mustChangePassword ? { mustChangePassword: true as const } : {}) };
}

/* ---- setup wizard (X-Setup-Code on every call except state) ---- */
export const setupApi = {
  state: () => call<SetupState>("/api/setup/state"),
  license: (code: string, licenseText: string) => call<SetupLicense>("/api/setup/license", json("POST", { licenseText }), code),
  domain: (code: string) => call<{ appPublicUrl: string; licensed: true }>("/api/setup/domain", json("POST", { confirm: true }), code),
  owner: (code: string, b: OwnerInput) =>
    call<{ ownerId: string }>("/api/setup/owner", json("POST", b), code),
  firm: (code: string, form: FormData) => call<{ firmId: string }>("/api/setup/firm", { method: "PUT", body: form }, code),
  whatsapp: (code: string, b: WhatsAppInput | { skip: true }) =>
    call<{ configured: boolean }>("/api/setup/integrations/whatsapp", json("PUT", b), code),
  email: (code: string, b: EmailInput | { skip: true }) =>
    call<{ configured: boolean }>("/api/setup/integrations/email", json("PUT", b), code),
  test: (code: string, which: "whatsapp" | "email" | "storage", to?: string) =>
    call<{ ok: boolean; detail: string }>(`/api/setup/integrations/${which}/test`, json("POST", to ? { to } : {}), code),
  health: (code: string) => call<{ checks: HealthCheck[] }>("/api/setup/health", {}, code),
  complete: (code: string) => call<{ redirect: string }>("/api/setup/complete", { method: "POST" }, code),
};

/* ---- license (owner; firm admin read-only) ---- */
export const licenseApi = {
  get: () => call<LicenseView>("/api/license"),
  paste: (licenseText: string) => call<LicenseView>("/api/license", json("POST", { licenseText })),
  recover: (b: { token: string; newPassword: string; newEmail?: string; newPhone?: string }) =>
    call<{ ok: true }>("/api/license/recover", json("POST", b)),
};

/** There is no /login page in this app: the sign-in form is the home page. API.md L4 says `redirect: "/login"`, so map it. */
export const SIGN_IN_PATH = "/";
export const signInPath = (redirect?: string): string => (!redirect || redirect === "/login" ? SIGN_IN_PATH : redirect);
