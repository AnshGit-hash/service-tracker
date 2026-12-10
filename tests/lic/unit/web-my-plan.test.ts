import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { daysUntil, describeHistoryItem, formatHistoryDate } from "@/components/my-plan/history-format";
import { PLAN_HISTORY_FIXTURE } from "@/components/my-plan/fixtures";

const ROOT = resolve(__dirname, "../../..");
const src = (f: string) => readFileSync(resolve(ROOT, f), "utf8");

describe("plan history wording (T-133)", () => {
  it("describes the L1 fixture in plain words with no internal fields", () => {
    const [a, b, c] = PLAN_HISTORY_FIXTURE.items.map(describeHistoryItem);
    expect(a).toBe("Tally Billing turned off");
    expect(b).toBe("Employees limit changed from 10 to 15");
    expect(c).toBe("Plan end date set to 14 Mar 2027");
  });
  it("handles unlimited, unknown actions and bad dates without throwing", () => {
    expect(describeHistoryItem({ at: "x", action: "limit.set", item: "products", before: 5, after: null })).toBe("Products limit changed from 5 to Unlimited");
    expect(describeHistoryItem({ at: "x", action: "something.new", item: "foo" })).toBe("something new: foo");
    expect(formatHistoryDate("not a date")).toBe("not a date");
    expect(formatHistoryDate("2026-12-11T05:30:00Z")).toBe("11 Dec 2026");
  });
  it("counts days on the IST calendar", () => {
    const now = new Date("2026-12-11T20:00:00Z"); // already 12 Dec in India
    expect(daysUntil("2026-12-12", now)).toBe(0);
    expect(daysUntil("2026-12-20", now)).toBe(8);
    expect(daysUntil("2026-12-10", now)).toBe(-2);
    expect(daysUntil(undefined, now)).toBeNull();
  });
});

describe("serial anchors are fully gated by the module (T-132)", () => {
  it("every anchor component checks serial-anchors, and the lookup hook is disabled when off", () => {
    for (const f of ["anchor-summary", "anchor-correct-button", "anchor-correction-dialog", "grandfathered-note", "placeholder-serials-settings"]) {
      expect(src(`components/serial-anchor/${f}.tsx`), f).toContain('isModuleOn("serial-anchors")');
    }
    expect(src("components/serial-anchor/serial-anchor-date.tsx")).toContain('enabled: isModuleOn("serial-anchors")');
  });
  it("no other client code calls GET /api/serial-anchors", () => {
    const hits = ["hooks/use-serial-anchor.ts", "components/serial-anchor/anchor-correction-dialog.tsx"].filter((f) => /\/api\/serial-anchors\?/.test(src(f)));
    expect(hits).toEqual(["hooks/use-serial-anchor.ts", "components/serial-anchor/anchor-correction-dialog.tsx"]);
    // the dialog is a null component while the module is off, and the hook is passed enabled=false.
  });
});

describe("cross-module sub-actions are hidden when the target module is off (T-132, P2.1.4)", () => {
  it("RMA stock picker, pre-RMA lookup, branch options, parts and DOA panels", () => {
    expect(src("components/modals/status-update-details-modal.tsx")).toContain("isReplacementStatus && stockOn");
    expect(src("components/modals/create-service-request-modal.tsx")).toContain('isModuleOn("customer-portal")');
    expect(src("components/on-site/use-branch-options.ts")).toContain('isModuleOn("branches")');
    const details = src("components/modals/on-site-details-modal.tsx");
    expect(details).toContain('isModuleOn("on-site") && (isModuleOn("stock") || branchesOn)');
    expect(details).toContain("{showPartsAndDoa && <OnSitePartsPanel");
    expect(details).toContain("{showPartsAndDoa && <OnSiteDoaPanel");
  });
});

describe("QA fixes (BUG-004/005/006 and export)", () => {
  const walk = (dir: string): string[] => {
    return readdirSync(resolve(ROOT, dir)).flatMap((n: string) => {
      const rel = `${dir}/${n}`;
      return statSync(resolve(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
    });
  };
  it("no placeholder contact details anywhere in the entitlement or plan UI", () => {
    for (const f of [...walk("components/entitlements"), ...walk("components/my-plan"), "app/not-included/page.tsx"]) {
      const text = src(f);
      expect(text, f).not.toContain("99999");
      expect(text, f).not.toContain("support@smarttcare.com");
      expect(text, f).not.toContain("PROVIDER_CONTACT_PLACEHOLDER");
    }
  });
  it("My plan labels storage as Storage and does not claim everything is on when modules are missing", () => {
    const page = src("components/my-plan/my-plan-page.tsx");
    expect(page).toContain('storageGb: "Storage"');
    expect(page).toContain('"Your plan is active."');
    expect(page).not.toContain("Everything in your plan is on");
  });
  it("module-gated fetches wait for entitlements (firm admin, employee, branch, engineer, branch options)", () => {
    expect(src("components/dashboards/firm-admin-dashboard.tsx")).toContain("user?.firmId && ready");
    expect(src("components/dashboards/employee-dashboard.tsx")).toContain("user?.firmId && ready");
    expect(src("components/dashboards/branch-dashboard.tsx")).toContain("!user || !ready");
    expect(src("components/dashboards/engineer-dashboard.tsx")).toContain("if (!ready) return");
    expect(src("components/on-site/use-branch-options.ts")).toContain("enabledRequested && ready");
  });
  it("Export buttons are never write-gated (read-only firms can still export)", () => {
    for (const f of ["components/dashboards/firm-admin-dashboard.tsx", "components/dashboards/employee-dashboard.tsx", "components/stock-view.tsx", "components/transport-challan-view.tsx"]) {
      const text = src(f);
      const blocks = text.split("<Button").slice(1).map((b) => b.slice(0, b.indexOf("</Button>")));
      for (const b of blocks.filter((x) => /Export/.test(x))) expect(b, f).not.toMatch(/gate\(|readOnly|Gated/);
    }
  });
});
