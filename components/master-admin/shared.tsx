"use client";
// Small reusable pieces for the master-admin screens: states, diff list, dependency dialog, status chip.

import type { ReactNode } from "react";
import { AlertTriangle, ArrowRight, Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { describeAccessState, moduleName, type DependencyPrompt, type DiffItem, type ServerDependencyPrompt } from "./logic";
import { DIALOG, OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import type { AccessState } from "./types";

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-10 w-full bg-gray-700" />)}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-md border border-red-800 bg-red-950/40 p-4 text-sm text-red-100">
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
      <div className="flex-1"><p className="font-medium">{message}</p></div>
      <Button size="sm" variant="outline" className={OUTLINE_BTN} onClick={onRetry}>Try again</Button>
    </div>
  );
}

export function EmptyBlock({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-gray-700 p-6 text-center text-sm text-gray-400">{children}</p>;
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warning"; title?: string; children: ReactNode }) {
  const cls = tone === "warning" ? "border-yellow-700 bg-yellow-950/40 text-yellow-100" : "border-blue-800 bg-blue-950/40 text-blue-100";
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div className={`flex items-start gap-3 rounded-md border p-3 text-sm ${cls}`} role={tone === "warning" ? "alert" : undefined}>
      <Icon className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
      <div>{title && <p className="font-medium">{title}</p>}<div>{children}</div></div>
    </div>
  );
}

const STATE_CLASS: Record<AccessState, string> = {
  active: "bg-green-700 text-white",
  grace: "bg-yellow-700 text-white",
  readOnly: "bg-orange-700 text-white",
  blocked: "bg-red-700 text-white",
};
export function StateChip({ state }: { state: AccessState }) {
  return <Badge className={STATE_CLASS[state]}>{describeAccessState(state)}</Badge>;
}

/** Old -> new list used by every confirm dialog. */
export function DiffList({ items }: { items: DiffItem[] }) {
  if (items.length === 0) return <p className="text-sm text-gray-400">No changes.</p>;
  return (
    <ul className="divide-y divide-gray-700 rounded-md border border-gray-700 text-sm" aria-label="Changes">
      {items.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <span className="min-w-0 flex-1 text-white">{d.label}</span>
          <span className="flex items-center gap-2"><span className="text-gray-400">{d.from}</span><ArrowRight className="h-3 w-3 text-gray-400" aria-label="to" /><b className="text-white">{d.to}</b></span>
        </li>
      ))}
    </ul>
  );
}

/** Prompt when a switch needs other switches (client) - US-003 wording from DESIGN 5.1. */
export function DependencyDialog({ prompt, onConfirm, onCancel }: { prompt: DependencyPrompt | null; onConfirm: () => void; onCancel: () => void }) {
  const n = prompt?.others.length ?? 0;
  const list = prompt?.others.map(moduleName).join(", ");
  return (
    <Dialog open={!!prompt} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className={DIALOG}>
        {prompt && (
          <>
            <DialogHeader>
              <DialogTitle>{prompt.kind === "enable" ? `${moduleName(prompt.module)} needs other modules` : `Turning off ${moduleName(prompt.module)} also turns off other modules`}</DialogTitle>
              <DialogDescription className="text-gray-300">
                {prompt.kind === "enable"
                  ? `To turn on ${moduleName(prompt.module)}, these must also be on: ${list}.`
                  : `These modules need ${moduleName(prompt.module)} and would stop working: ${list}. Nothing is deleted; their data comes back if you turn them on again.`}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" className={OUTLINE_BTN} onClick={onCancel}>Cancel</Button>
              <Button className={PRIMARY_BTN} onClick={onConfirm}>{prompt.kind === "enable" ? `Turn on all ${n + 1}` : `Turn off all ${n + 1}`}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Prompt built from the server's 422 body: "Enable required" / "Turn these off too". */
export function ServerDependencyDialog({ prompt, onChoose, onCancel }: { prompt: ServerDependencyPrompt | null; onChoose: (c: "enable" | "disable") => void; onCancel: () => void }) {
  return (
    <Dialog open={!!prompt} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className={DIALOG}>
        {prompt && (
          <>
            <DialogHeader>
              <DialogTitle>These modules depend on each other</DialogTitle>
              <DialogDescription className="text-gray-300">Nothing was saved. Fix the combination below.</DialogDescription>
            </DialogHeader>
            <ul className="list-disc pl-5 text-sm text-gray-200">{prompt.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" className={OUTLINE_BTN} onClick={onCancel}>Cancel</Button>
              {prompt.disable.length > 0 && <Button variant="outline" className={OUTLINE_BTN} onClick={() => onChoose("disable")}>Turn these off too</Button>}
              {prompt.enable.length > 0 && <Button className={PRIMARY_BTN} onClick={() => onChoose("enable")}>Enable required</Button>}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
