// components/entitlements/cache.ts
// Last known entitlements per user in localStorage, so a reload does not flash every module on
// before the first fetch. Also the hand-off point for entitlements that arrive in a login
// response (AuthProvider writes them here before setting the user). Never holds secrets.

const KEY = "entitlements_data";

interface Cached { userId: string; entitlements: unknown }

export function writeEntitlementsCache(userId: string, entitlements: unknown): void {
  try { localStorage.setItem(KEY, JSON.stringify({ userId, entitlements } satisfies Cached)); } catch { /* storage full/blocked */ }
}

export function readEntitlementsCache(userId: string): unknown | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Cached;
    return c && c.userId === userId ? c.entitlements : null;
  } catch { return null; }
}

export function clearEntitlementsCache(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
