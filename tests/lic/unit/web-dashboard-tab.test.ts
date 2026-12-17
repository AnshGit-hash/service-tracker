// `?tab=` links into a dashboard, for example "See your plan" on /not-included.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_ENTITLEMENTS } from "@/components/entitlements/legacy";
import { useDashboardTab } from "@/components/entitlements/use-dashboard-tab";

const nav = vi.hoisted(() => ({ search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/components/auth-provider", () => ({ useAuth: () => ({ user: { role: "firmAdmin" } }) }));
vi.mock("@/components/entitlements/entitlements-provider", () => ({
  useEntitlements: () => ({ entitlements: LEGACY_ENTITLEMENTS, ready: true }),
}));

/** The tab a dashboard shows on its first render. */
function firstTab(extraTabs: string[] = ["plan"]): string {
  const Probe = () => createElement("i", null, useDashboardTab("requests", extraTabs).tab);
  return renderToStaticMarkup(createElement(Probe)).replace(/<[^>]+>/g, "");
}

describe("useDashboardTab: the tab in the link", () => {
  // On a <Link> click Next.js renders the new page first and changes the address bar after that, so
  // window.location still holds the page the user came from.
  beforeEach(() => vi.stubGlobal("window", { location: { search: "?module=installation" } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    nav.search = "";
  });

  it("opens My plan from a link, although the address bar still shows the previous page", () => {
    nav.search = "tab=plan";
    expect(firstTab()).toBe("plan");
  });
  it("opens an ordinary tab from a link", () => {
    nav.search = "tab=employees";
    expect(firstTab()).toBe("employees");
  });
  it("falls back to the first tab without a tab, with an unknown one, or when the panel is not offered", () => {
    expect(firstTab()).toBe("requests");
    nav.search = "tab=nonsense";
    expect(firstTab()).toBe("requests");
    nav.search = "tab=plan";
    expect(firstTab([])).toBe("requests");
  });
});
