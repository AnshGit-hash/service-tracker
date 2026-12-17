"use client";

// components/entitlements/use-dashboard-tab.ts
// Tab state for a dashboard: the visible tabs for this user, the active one, and `?tab=` deep
// links. A link to a switched-off module goes to /not-included.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { useEntitlements } from "./entitlements-provider";
import { notIncludedHrefForTab, visibleTabs } from "./surfaces";

/**
 * `extraTabs`: panels reachable by `?tab=` / setTab that are not in the tab strip (for example "plan").
 */
export function useDashboardTab(fallbackTab: string, extraTabs: string[] = []) {
  const { user } = useAuth();
  const { entitlements, ready } = useEntitlements();
  const router = useRouter();
  const params = useSearchParams();
  const role = user?.role ?? "";
  const permissions = user?.permissions;

  const tabs = useMemo(() => visibleTabs(role, permissions, entitlements), [role, permissions, entitlements]);
  // From the router, not window.location: on a <Link> click the address bar changes only after this first render.
  const [requested, setRequested] = useState<string | null>(() => params.get("tab"));

  // Deep link to an off module -> friendly page. Waits for real entitlements.
  useEffect(() => {
    if (!requested || !ready || !role) return;
    const href = notIncludedHrefForTab(role, requested, permissions, entitlements);
    if (href) router.replace(href);
  }, [requested, ready, role, permissions, entitlements, router]);

  const tab = requested && (tabs.includes(requested) || extraTabs.includes(requested)) ? requested : tabs[0] ?? fallbackTab;
  const setTab = useCallback((value: string) => setRequested(value), []);
  return { tab, setTab, tabs, has: (value: string) => tabs.includes(value) };
}
