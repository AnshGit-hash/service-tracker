// components/my-plan/fixtures.ts
// Fixtures from API.md L1 (plan-history). Used by tests only; the page always calls the API.
import type { PlanHistoryItem } from "./history-format";

export const PLAN_HISTORY_FIXTURE: { items: PlanHistoryItem[]; nextCursor: string | null } = {
  items: [
    { at: "2026-12-11T05:30:00Z", action: "module.set", item: "tally-billing", before: true, after: false, by: "SmartCare", note: "Moved to Pro plan" },
    { at: "2026-12-04T05:30:00Z", action: "limit.set", item: "employees", before: 10, after: 15, by: "SmartCare" },
    { at: "2026-03-14T05:30:00Z", action: "expiry.set", item: "expiry", before: null, after: "2027-03-14", by: "SmartCare" },
  ],
  nextCursor: null,
};
