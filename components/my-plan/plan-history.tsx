"use client";

// components/my-plan/plan-history.tsx
// Read-only plan history (GET /api/firm-admin/plan-history). Loading, empty, error and success.

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeHistoryItem, formatHistoryDate, type PlanHistoryItem } from "./history-format";

const PAGE = 20;

export function PlanHistory() {
  const [items, setItems] = useState<PlanHistoryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "unavailable">("loading");
  const [more, setMore] = useState(false);

  const load = useCallback(async (after: string | null) => {
    if (after) setMore(true); else setState("loading");
    try {
      const qs = new URLSearchParams({ limit: String(PAGE) });
      if (after) qs.set("cursor", after);
      const res = await fetch(`/api/firm-admin/plan-history?${qs}`, { cache: "no-store" });
      if (res.status === 404) { setState("unavailable"); return; } // older server
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const got: PlanHistoryItem[] = Array.isArray(data?.items) ? data.items : [];
      setItems((prev) => (after ? [...prev, ...got] : got));
      setCursor(typeof data?.nextCursor === "string" ? data.nextCursor : null);
      setState("ready");
    } catch {
      setState("error");
    } finally {
      setMore(false);
    }
  }, []);

  // Initial load on mount (external data, not derived state).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(null); }, [load]);

  return (
    <section aria-labelledby="plan-history-h" className="rounded-lg border border-gray-700 bg-gray-800">
      <h3 id="plan-history-h" className="px-4 pt-4 text-white font-semibold">Plan history</h3>
      {state === "loading" && <p role="status" className="p-4 text-sm text-gray-400 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading history...</p>}
      {state === "unavailable" && <p className="p-4 text-sm text-gray-400">Plan history is not available yet.</p>}
      {state === "error" && (
        <div role="alert" className="p-4 text-sm text-red-300 flex items-center gap-3">
          Could not load the plan history.
          <Button size="sm" variant="outline" className="border-gray-600 text-white bg-transparent hover:bg-gray-700" onClick={() => load(null)}>Try again</Button>
        </div>
      )}
      {state === "ready" && items.length === 0 && <p className="p-4 text-sm text-gray-400">No changes yet. Changes made by your provider will appear here.</p>}
      {state === "ready" && items.length > 0 && (
        <div className="overflow-x-auto" tabIndex={0} aria-label="Plan history table">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-gray-400"><th className="px-4 py-2 font-medium">When</th><th className="px-4 py-2 font-medium">What changed</th></tr></thead>
            <tbody>
              {items.map((h, i) => (
                <tr key={`${h.at}-${i}`} className="border-t border-gray-700 text-gray-200">
                  <td className="px-4 py-2 whitespace-nowrap">{formatHistoryDate(h.at)}</td>
                  <td className="px-4 py-2">{describeHistoryItem(h)}{h.note ? <span className="block text-xs text-gray-400">{h.note}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {cursor && (
            <div className="p-3">
              <Button size="sm" variant="outline" disabled={more} className="border-gray-600 text-white bg-transparent hover:bg-gray-700" onClick={() => load(cursor)}>
                {more ? "Loading..." : "Show older"}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
