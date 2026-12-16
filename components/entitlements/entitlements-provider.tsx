"use client";

// components/entitlements/entitlements-provider.tsx
//
// Loads the signed-in user's entitlements and keeps them fresh:
//  - first value: login response (cached by AuthProvider) or last cache, then GET /api/me/entitlements
//  - refetch when any API response carries a different X-SC-Entitlements-Version
//  - refetch on window focus / tab becoming visible, and every 60 s while visible
//  - refetch (throttled) after a 403 FEATURE_DISABLED / ACCESS_* / LIMIT_REACHED
// No `entitlements` from the server (older server, 404) => LEGACY (everything on) = today's behaviour.

import type React from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { toast } from "@/hooks/use-toast";
import { canUse as canUseFn, isModuleOn } from "./access";
import { readEntitlementsCache, writeEntitlementsCache } from "./cache";
import { describeApiError, readApiError, shouldRefreshEntitlements, type ApiErrorBody, type DescribedError } from "./error-codes";
import { LEGACY_ENTITLEMENTS, normalizeEntitlements } from "./legacy";
import type { LimitKey, ModuleKey } from "./module-keys";
import { NO_PROVIDER_CONTACT, type Entitlements, type ProviderContact } from "./types";

export const ENTITLEMENTS_URL = "/api/me/entitlements";
export const VERSION_HEADER = "x-sc-entitlements-version";
export const POLL_INTERVAL_MS = 60_000;
const MIN_REFETCH_GAP_MS = 5_000;

export type EntitlementsStatus = "idle" | "loading" | "ready" | "error" | "unsupported";

export interface EntitlementsContextValue {
  /** Always a complete object. LEGACY (all on) until/unless the server says otherwise. */
  entitlements: Entitlements;
  status: EntitlementsStatus;
  /** True once real data (login response, cache or fetch) is in; false => show a skeleton, not tabs. */
  ready: boolean;
  /** True when the server sent nothing usable (older server): everything is on. */
  isLegacyFallback: boolean;
  /** Firm module is on (ignores the user's own permissions). */
  isModuleOn: (key: ModuleKey) => boolean;
  /** Module on AND the user's role/permissions allow it. */
  canUse: (key: ModuleKey) => boolean;
  /** Read-only / limit disabling applies: server limits enforcement is "on" and this is not a Founder override session. */
  writesEnforced: boolean;
  /** null = unlimited. */
  limitOf: (key: LimitKey) => number | null;
  provider: ProviderContact;
  refresh: () => Promise<void>;
  /** Maps an API error body/response to the message, refetching entitlements if it implies a change. */
  describeError: (body: ApiErrorBody | null | undefined) => DescribedError;
  /** describeError + toast. Accepts a failed Response or an already-parsed body. Returns the message. */
  notifyApiError: (source: Response | ApiErrorBody | null | undefined) => Promise<string>;
}

const noop = async () => {};
const DEFAULT_VALUE: EntitlementsContextValue = {
  entitlements: LEGACY_ENTITLEMENTS,
  status: "idle",
  ready: false,
  isLegacyFallback: true,
  isModuleOn: () => true,
  canUse: () => true,
  writesEnforced: false,
  limitOf: () => null,
  provider: NO_PROVIDER_CONTACT,
  refresh: noop,
  describeError: (b) => describeApiError(b),
  notifyApiError: async () => "",
};

const EntitlementsContext = createContext<EntitlementsContextValue>(DEFAULT_VALUE);

export function EntitlementsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const role = user?.role;
  const permissions = user?.permissions;

  // One snapshot, tagged with the user it belongs to, so a sign-out or user switch never
  // shows the previous user's modules (derived below instead of reset in an effect).
  const [snap, setSnap] = useState<{ uid: string; ent: Entitlements; legacy: boolean; status: EntitlementsStatus } | null>(null);
  const mine = snap && snap.uid === userId ? snap : null;
  const entitlements = mine?.ent ?? LEGACY_ENTITLEMENTS;
  const status: EntitlementsStatus = userId ? (mine?.status ?? "loading") : "idle";
  const legacyFallback = mine?.legacy ?? true;

  const inFlight = useRef<Promise<void> | null>(null);
  const lastFetchAt = useRef(0);
  const seenVersion = useRef<string | null>(null); // latest X-SC-Entitlements-Version observed
  const unsupported = useRef(false);
  const userIdRef = useRef<string | null>(null);
  useEffect(() => { userIdRef.current = userId; }, [userId]);

  const apply = useCallback((raw: unknown, uid: string, st: EntitlementsStatus) => {
    const hasPayload = !!raw && typeof raw === "object" && (raw as { modules?: unknown }).modules !== undefined;
    setSnap({ uid, ent: normalizeEntitlements(raw), legacy: !hasPayload, status: st });
    if (hasPayload) writeEntitlementsCache(uid, raw);
  }, []);
  /** Records a failed/unsupported fetch without discarding a snapshot that is already good. */
  const setStatusFor = useCallback((uid: string, st: EntitlementsStatus) => {
    setSnap((p) => (p && p.uid === uid
      ? { ...p, status: p.status === "ready" ? p.status : st }
      : { uid, ent: LEGACY_ENTITLEMENTS, legacy: true, status: st }));
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const uid = userIdRef.current;
    if (!uid || unsupported.current) return;
    if (inFlight.current) return inFlight.current;
    lastFetchAt.current = Date.now();
    const run = (async () => {
      try {
        const res = await fetch(ENTITLEMENTS_URL, { headers: { Accept: "application/json" }, cache: "no-store" });
        if (userIdRef.current !== uid) return; // signed out / switched while waiting
        if (res.status === 404 || res.status === 405 || res.status === 501) {
          unsupported.current = true; // older server: stay on today's behaviour, stop asking
          setStatusFor(uid, "unsupported");
          return;
        }
        if (!res.ok) { setStatusFor(uid, "error"); return; }
        const data = await res.json();
        const v = res.headers.get(VERSION_HEADER);
        if (v) seenVersion.current = v;
        apply(data?.entitlements ?? data, uid, "ready");
      } catch {
        if (userIdRef.current === uid) setStatusFor(uid, "error");
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [apply, setStatusFor]);

  // Throttled refresh for focus / visibility / error-driven triggers.
  const refreshSoon = useCallback(() => {
    if (Date.now() - lastFetchAt.current >= MIN_REFETCH_GAP_MS) void refresh();
  }, [refresh]);

  // Sign-in / sign-out / user switch: seed from login response or cache, then fetch.
  useEffect(() => {
    unsupported.current = false;
    seenVersion.current = null;
    // No user: nothing to load. (The cache is cleared by AuthProvider.logout; user is also
    // null on first paint, so it must not be cleared here.)
    if (!userId) return;
    userIdRef.current = userId;
    const seed = readEntitlementsCache(userId);
    if (seed) {
      // Seeding from an external store (localStorage / login response) once per user.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      apply(seed, userId, "ready");
      seenVersion.current = normalizeEntitlements(seed).version;
    }
    lastFetchAt.current = 0;
    void refresh();
  }, [userId, apply, refresh]);

  // Version header observer: wraps window.fetch once. Only reads headers; never alters a
  // request or response, so existing screens behave as before.
  useEffect(() => {
    if (!userId || typeof window === "undefined") return;
    const original = window.fetch;
    const wrapped: typeof window.fetch = async (input, init) => {
      const res = await original.call(window, input, init);
      try {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const u = new URL(url, window.location.origin);
        if (u.origin === window.location.origin && u.pathname.startsWith("/api/")) {
          const v = res.headers.get(VERSION_HEADER);
          if (u.pathname === ENTITLEMENTS_URL) {
            if (v) seenVersion.current = v;
          } else {
            if (v && seenVersion.current !== null && v !== seenVersion.current) {
              seenVersion.current = v; // set first: no refetch loop if payload.version differs from the header
              lastFetchAt.current = 0;
              void refresh();
            } else if (v && seenVersion.current === null) {
              seenVersion.current = v;
            }
            if (res.status === 403) {
              void readApiError(res).then((b) => { if (shouldRefreshEntitlements(b)) refreshSoon(); });
            }
          }
        }
      } catch { /* observing must never break a request */ }
      return res;
    };
    window.fetch = wrapped;
    return () => { if (window.fetch === wrapped) window.fetch = original; };
  }, [userId, refresh, refreshSoon]);

  // Focus, visibility, and 60 s poll while visible.
  useEffect(() => {
    if (!userId) return;
    const onFocus = () => refreshSoon();
    const onVisible = () => { if (document.visibilityState === "visible") refreshSoon(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_INTERVAL_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [userId, refresh, refreshSoon]);

  const describeError = useCallback((body: ApiErrorBody | null | undefined) => {
    const d = describeApiError(body, { role, edition: entitlements.edition });
    if (d.refreshEntitlements) refreshSoon();
    return d;
  }, [role, entitlements.edition, refreshSoon]);

  const notifyApiError = useCallback(async (source: Response | ApiErrorBody | null | undefined) => {
    const body = typeof Response !== "undefined" && source instanceof Response ? await readApiError(source) : (source as ApiErrorBody | null | undefined);
    const d = describeError(body);
    toast({ variant: "destructive", description: d.message });
    return d.message;
  }, [describeError]);

  const value = useMemo<EntitlementsContextValue>(() => {
    const u = { role, permissions };
    const prov = entitlements.provider;
    return {
      entitlements,
      status,
      ready: !userId || status === "ready" || status === "unsupported" || status === "error",
      isLegacyFallback: legacyFallback,
      isModuleOn: (key) => isModuleOn(entitlements, key),
      canUse: (key) => canUseFn(u, entitlements, key),
      writesEnforced: entitlements.enforcement.limits === "on" && !entitlements.masterOverride,
      limitOf: (key) => entitlements.limits[key] ?? null,
      provider: {
        name: prov?.name || null,
        email: prov?.email || null,
        phone: prov?.phone || null,
      },
      refresh,
      describeError,
      notifyApiError,
    };
  }, [entitlements, status, legacyFallback, userId, role, permissions, refresh, describeError, notifyApiError]);

  return <EntitlementsContext.Provider value={value}>{children}</EntitlementsContext.Provider>;
}

/** Entitlements + helpers. Outside a provider it returns the everything-on default (never throws). */
export function useEntitlements(): EntitlementsContextValue {
  return useContext(EntitlementsContext);
}

/** True when the firm has the module AND this user's role/permissions allow it. */
export function useCanUse(key: ModuleKey): boolean {
  return useContext(EntitlementsContext).canUse(key);
}
