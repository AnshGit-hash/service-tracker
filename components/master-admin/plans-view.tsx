"use client";
// Plans tab: list of templates + editor + support contact (DESIGN 5.1).

import { useState } from "react";
import { Lock, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MODULE_KEYS } from "@/components/entitlements/module-keys";
import { masterAdminApi } from "./api";
import { countOn, formatLimitValue } from "./logic";
import { PlanEditor } from "./plan-editor";
import { ProviderContactCard } from "./provider-contact-card";
import { ErrorBlock, LoadingBlock } from "./shared";
import { CARD, OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import { useLoad } from "./use-load";
import type { PlanTemplate } from "./types";

type Mode = { type: "list" } | { type: "edit"; plan: PlanTemplate } | { type: "new"; seed?: PlanTemplate };

export function PlansView() {
  const [mode, setMode] = useState<Mode>({ type: "list" });
  const [showArchived, setShowArchived] = useState(false);
  const { data, loading, error, reload } = useLoad(() => masterAdminApi.listPlans(), "plans");

  if (mode.type !== "list") {
    return (
      <PlanEditor
        key={mode.type === "edit" ? mode.plan.id : `new-${mode.seed?.id ?? "blank"}`}
        plan={mode.type === "edit" ? mode.plan : undefined}
        seed={mode.type === "new" ? mode.seed : undefined}
        onBack={() => setMode({ type: "list" })}
        onChanged={() => { reload(); setMode({ type: "list" }); }}
        onDuplicate={(p) => setMode({ type: "new", seed: p })}
      />
    );
  }

  const plans = data ?? [];
  const visible = plans.filter((p) => showArchived || !p.archived);
  const archived = plans.filter((p) => p.archived).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Plans</h2>
          <p className="max-w-2xl text-sm text-gray-400">Plan templates are starting points. After you give a plan to a firm, you can still change any single feature or limit for that firm.</p>
        </div>
        <Button className={PRIMARY_BTN} onClick={() => setMode({ type: "new" })}><Plus className="h-4 w-4 mr-2" />New plan</Button>
      </div>

      {loading && !data ? <LoadingBlock /> : error && !data ? <ErrorBlock message="Could not load plans. Check your connection and try again." onRetry={reload} /> : (
        <div className={`${CARD} rounded-md border overflow-x-auto`}>
          <Table>
            <TableHeader>
              <TableRow className="border-gray-700 hover:bg-transparent">
                {["Plan", "Firms on it", "Modules", "Employees", "Requests / month", "Storage", "Grace + read-only", ""].map((h, i) => <TableHead key={i} className="text-gray-300">{h || <span className="sr-only">Actions</span>}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((p) => (
                <TableRow key={p.id} className={`border-gray-700 hover:bg-gray-700/40 ${p.system ? "border-l-4 border-l-gray-500" : ""}`}>
                  <TableCell>
                    <div className="flex items-center gap-2 font-medium text-white">{p.name}
                      {p.system && <Badge variant="secondary" className="bg-gray-600 text-white"><Lock className="h-3 w-3 mr-1" aria-hidden />System</Badge>}
                      {p.archived && <Badge variant="outline" className="border-gray-500 text-gray-300">Archived</Badge>}
                    </div>
                    <div className="text-xs text-gray-400">{p.system ? "Every firm that existed before plans. Cannot be deleted." : p.description}</div>
                  </TableCell>
                  <TableCell className="text-gray-200">{p.firmCount}{p.firmsWithOverrides > 0 && <span className="text-xs text-gray-400"> ({p.firmsWithOverrides} with overrides)</span>}</TableCell>
                  <TableCell className="text-gray-200">{countOn(p.modules)} of {MODULE_KEYS.length}</TableCell>
                  <TableCell className="text-gray-200">{p.system && p.limits.employees !== null ? "As today" : formatLimitValue("employees", p.limits.employees)}</TableCell>
                  <TableCell className="text-gray-200">{p.system ? "100 or 200, as today" : formatLimitValue("monthlyServiceRequests", p.limits.monthlyServiceRequests)}</TableCell>
                  <TableCell className="text-gray-200">{formatLimitValue("storageGb", p.limits.storageGb)}</TableCell>
                  <TableCell className="text-gray-200">{p.lifecycle.graceDays} + {p.lifecycle.readOnlyDays} days</TableCell>
                  <TableCell className="text-right"><Button size="sm" variant="outline" className={OUTLINE_BTN} onClick={() => setMode({ type: "edit", plan: p })}>{p.system ? "View" : "Edit"}<span className="sr-only"> {p.name}</span></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-sm text-gray-400">
        Archived plans ({archived}) stay attached to the firms already using them.{" "}
        <button type="button" className="underline hover:text-white" onClick={() => setShowArchived((v) => !v)}>{showArchived ? "Hide archived" : "Show archived"}</button>
      </p>

      <ProviderContactCard />
    </div>
  );
}
