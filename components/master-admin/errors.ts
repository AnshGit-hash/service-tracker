// components/master-admin/errors.ts
// Error bodies of the master-admin routes (lib/services/planHttp.ts): `{ error, ...extra }` where extra can be
// `code: "VALIDATION", fields`, `code: "MODULE_DEPENDENCY", missing, dependants` or `currentVersion` (409).
export class MasterAdminApiError extends Error {
  constructor(public status: number, public code: string | undefined, message: string, public body: unknown = undefined) {
    super(message);
    this.name = "MasterAdminApiError";
  }

  /** Per-field messages of a 400 VALIDATION. */
  get fields(): Record<string, string> | undefined {
    const f = (this.body as { fields?: unknown } | undefined)?.fields;
    return f && typeof f === "object" ? (f as Record<string, string>) : undefined;
  }

  /** The firm's current version in a 409. */
  get currentVersion(): number | undefined {
    const v = (this.body as { currentVersion?: unknown } | undefined)?.currentVersion;
    return typeof v === "number" ? v : undefined;
  }
}

export const isConflict = (e: unknown): e is MasterAdminApiError => e instanceof MasterAdminApiError && e.status === 409;
export const isDependencyError = (e: unknown): e is MasterAdminApiError =>
  e instanceof MasterAdminApiError && e.status === 422 && e.code === "MODULE_DEPENDENCY";
export const isValidationError = (e: unknown): e is MasterAdminApiError =>
  e instanceof MasterAdminApiError && e.status === 400 && e.code === "VALIDATION";

/** A readable message: field messages of a VALIDATION error, else the server's `error`. */
export function errorMessage(e: unknown, fallback = "Something went wrong."): string {
  if (e instanceof MasterAdminApiError) {
    const fields = e.fields;
    if (fields) {
      const parts = Object.entries(fields).map(([k, v]) => (k === "body" ? v : `${k}: ${v}`));
      if (parts.length) return parts.join(" ");
    }
    return e.message;
  }
  return e instanceof Error ? e.message : fallback;
}
