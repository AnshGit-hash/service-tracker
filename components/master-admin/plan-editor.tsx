"use client";
// Plan template editor: create, rename, edit, duplicate, archive. System (Legacy) plans are read-only (DESIGN 5.1).

import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, ChevronLeft, Copy, Lock, Loader2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi } from "./api";
import { errorMessage, isDependencyError, type MasterAdminApiError } from "./errors";
import { LimitsEditor } from "./limits-editor";
import { PLAN_KEY_PATTERN, applyServerPrompt, buildPlanCreateBody, buildPlanUpdateBody, dependencyErrorToPrompt, diffPlans, parseLimitInput, planImpactText, planToggle, slugifyPlanKey, type DependencyPrompt, type ServerDependencyPrompt } from "./logic";
import { ModuleChecklist } from "./module-checklist";
import { DependencyDialog, DiffList, Notice, ServerDependencyDialog } from "./shared";
import { CARD, DIALOG, INPUT, OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import type { DependencyErrorBody, LimitKey, Lifecycle, ModuleKey, PlanApplyTo, PlanImpact, PlanTemplate } from "./types";
import { MODULE_KEYS } from "@/lib/modules";

interface Props {
  /** Existing plan (edit) or undefined (new). */
  plan?: PlanTemplate;
  /** Starting values for a new plan (Duplicate). */
  seed?: PlanTemplate;
  onBack: () => void;
  onChanged: () => void;
  onDuplicate?: (plan: PlanTemplate) => void;
}

const BLANK_MODULES = Object.fromEntries(MODULE_KEYS.map((k) => [k, false])) as PlanTemplate["modules"];
const BLANK_LIMITS: PlanTemplate["limits"] = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };

export function LifecycleField({ id, label, help, value, onChange, disabled }: { id: string; label: string; help: string; value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(String(value)); }
  const bad = parseLimitInput(text) === undefined || parseLimitInput(text) === null;
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-white">{label}</Label>
      <Input id={id} inputMode="numeric" disabled={disabled} value={text} aria-invalid={bad} className={`w-28 ${INPUT}`}
        onChange={(e) => { setText(e.target.value); const p = parseLimitInput(e.target.value); if (typeof p === "number") onChange(p); }} />
      <p className="text-xs text-gray-400">{bad ? "Whole number, 0 or more." : help}</p>
    </div>
  );
}

export function PlanEditor({ plan, seed, onBack, onChanged, onDuplicate }: Props) {
  const { toast } = useToast();
  const src = plan ?? seed;
  const isNew = !plan;
  const locked = !!plan?.system;
  const original = useMemo(() => ({
    modules: src?.modules ?? BLANK_MODULES, limits: src?.limits ?? BLANK_LIMITS, lifecycle: src?.lifecycle ?? { graceDays: 5, readOnlyDays: 30 },
  }), [src]);

  const [name, setName] = useState(plan ? plan.name : seed ? `${seed.name} copy` : "");
  const [description, setDescription] = useState(src?.description ?? "");
  const [key, setKey] = useState(plan ? plan.key : seed ? slugifyPlanKey(`${seed.name} copy`) : "");
  const [keyTouched, setKeyTouched] = useState(false);
  const [modules, setModules] = useState(original.modules);
  const [limits, setLimits] = useState(original.limits);
  const [lifecycle, setLifecycle] = useState<Lifecycle>(original.lifecycle);

  const [prompt, setPrompt] = useState<DependencyPrompt | null>(null);
  const [serverPrompt, setServerPrompt] = useState<ServerDependencyPrompt | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [applyTo, setApplyTo] = useState<PlanApplyTo>("new-only");
  const [note, setNote] = useState("");
  const [impact, setImpact] = useState<PlanImpact | null>(null);
  const [saving, setSaving] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = useMemo(() => diffPlans({ ...original }, { modules, limits, lifecycle }), [original, modules, limits, lifecycle]);
  const nameChanged = !!plan && name.trim() !== plan.name;
  const descChanged = !!plan && (description ?? "") !== (plan.description ?? "");
  const dirtyCount = changes.length + (nameChanged ? 1 : 0) + (descChanged ? 1 : 0);
  const keyOk = PLAN_KEY_PATTERN.test(key);
  const lifecycleOk = Number.isInteger(lifecycle.graceDays) && Number.isInteger(lifecycle.readOnlyDays);
  const canSave = !locked && !saving && name.trim().length > 0 && lifecycleOk && (isNew ? keyOk : dirtyCount > 0);

  const toggle = (k: ModuleKey, on: boolean) => {
    const r = planToggle(modules, k, on);
    if (r.prompt) setPrompt(r.prompt); else setModules(r.result);
  };

  const openConfirm = () => {
    if (isNew) { void save(); return; }
    setConfirmOpen(true); setImpact(null);
    const touchedModules = changes.some((c) => c.kind === "module") ? modules : undefined;
    const touchedLimits = changes.some((c) => c.kind === "limit") ? limits : undefined;
    masterAdminApi.planImpact(plan!.id, { modules: touchedModules, limits: touchedLimits }).then(setImpact).catch(() => setImpact(null));
  };

  async function save() {
    setSaving(true); setError(null);
    try {
      if (isNew) {
        const created = await masterAdminApi.createPlan(buildPlanCreateBody({ key, name, description, modules, limits, lifecycle }));
        toast({ title: "Plan created", description: `${created.name} was written to the audit log.` });
      } else {
        const res = await masterAdminApi.updatePlan(plan!.id, buildPlanUpdateBody({ nameChanged, descChanged, name, description, changes, modules, limits, lifecycle, applyTo, note }));
        toast({ title: "Plan saved", description: `It was written to the audit log.${applyTo === "firms-on-template" ? ` ${res.affectedFirms} firm(s) updated.` : ""}` });
      }
      setConfirmOpen(false);
      onChanged();
    } catch (e) {
      setConfirmOpen(false);
      if (isDependencyError(e)) setServerPrompt(dependencyErrorToPrompt((e as MasterAdminApiError).body as DependencyErrorBody));
      setError(errorMessage(e, "Could not save. Nothing was changed."));
    } finally { setSaving(false); }
  }

  async function setArchived(archived: boolean) {
    try {
      await masterAdminApi.setPlanArchived(plan!.id, archived);
      toast({ title: archived ? "Plan archived" : "Plan restored" });
      setArchiveOpen(false);
      onChanged();
    } catch (e) {
      toast({ title: "Could not do that", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    }
  }

  const impactText = planImpactText(impact?.firmCount ?? plan?.firmCount ?? 0, plan?.firmsWithOverrides ?? 0);
  const firmWord = (n: number) => `${n} ${n === 1 ? "firm" : "firms"}`;

  return (
    <div className="space-y-6 pb-24">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-gray-400">
        <button type="button" onClick={onBack} className="flex items-center gap-1 hover:text-white"><ChevronLeft className="h-4 w-4" />Plans</button>
        <span aria-hidden>/</span><span className="text-white">{isNew ? "New plan" : plan!.name}</span>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">{isNew ? "New plan" : locked ? `Plan: ${plan!.name}` : `Edit plan: ${plan!.name}`}</h2>
          {plan && <p className="text-sm text-gray-400">Used by {firmWord(plan.firmCount)}.{plan.archived && " Archived."}</p>}
        </div>
        {plan && (
          <div className="flex gap-2">
            <Button variant="outline" className={OUTLINE_BTN} onClick={() => onDuplicate?.(plan)}><Copy className="h-4 w-4 mr-2" />Duplicate</Button>
            {!locked && (plan.archived
              ? <Button variant="outline" className={OUTLINE_BTN} onClick={() => setArchived(false)}><ArchiveRestore className="h-4 w-4 mr-2" />Restore</Button>
              : <Button variant="outline" className={OUTLINE_BTN} onClick={() => setArchiveOpen(true)}><Archive className="h-4 w-4 mr-2" />Archive</Button>)}
          </div>
        )}
      </div>

      {locked && <Notice tone="info" title="Legacy is locked."> It keeps every existing firm exactly as it was before plans. You can look, but not change it. To change one firm, open the firm and change it there.</Notice>}
      {error && <div role="alert" className="rounded-md border border-red-800 bg-red-950/40 p-3 text-sm text-red-100">{error}</div>}

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">Plan name and description</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="plan-name" className="text-white">Plan name</Label>
            <Input id="plan-name" value={name} disabled={locked} maxLength={60} className={INPUT}
              onChange={(e) => { setName(e.target.value); if (isNew && !keyTouched) setKey(slugifyPlanKey(e.target.value)); }} />
          </div>
          {isNew && (
            <div className="space-y-1">
              <Label htmlFor="plan-key" className="text-white">Plan key</Label>
              <Input id="plan-key" value={key} aria-invalid={!keyOk} className={INPUT} onChange={(e) => { setKey(e.target.value); setKeyTouched(true); }} />
              <p className={`text-xs ${keyOk || !key ? "text-gray-400" : "text-red-400"}`}>2 to 32 characters: lowercase letters, numbers and dashes. Cannot be changed later.</p>
            </div>
          )}
          <div className="space-y-1 md:col-span-2">
            <Label htmlFor="plan-desc" className="text-white">Short description</Label>
            <Input id="plan-desc" value={description} disabled={locked} maxLength={120} className={INPUT} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">When a plan ends</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <LifecycleField id="grace" label="Grace days" help="Everything works, admins see a banner." value={lifecycle.graceDays} disabled={locked} onChange={(n) => setLifecycle((l) => ({ ...l, graceDays: n }))} />
          <LifecycleField id="readonly" label="Read-only days" help="View and export only. Then blocked." value={lifecycle.readOnlyDays} disabled={locked} onChange={(n) => setLifecycle((l) => ({ ...l, readOnlyDays: n }))} />
        </CardContent>
      </Card>

      <section aria-labelledby="feat-h" className="space-y-3">
        <h3 id="feat-h" className="text-lg font-semibold text-white">Features</h3>
        <ModuleChecklist modules={modules} onToggle={toggle} readOnly={locked} />
      </section>

      <section aria-labelledby="lim-h" className="space-y-3">
        <h3 id="lim-h" className="text-lg font-semibold text-white">Limits</h3>
        <LimitsEditor limits={limits} readOnly={locked} onChange={(k: LimitKey, v) => setLimits((l) => ({ ...l, [k]: v }))} />
      </section>

      {!locked && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-700 bg-gray-800/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center gap-3">
            <span className="text-sm text-gray-300" aria-live="polite">{isNew ? "New plan" : dirtyCount === 0 ? "No changes yet." : `${dirtyCount} unsaved ${dirtyCount === 1 ? "change" : "changes"}`}</span>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" className={OUTLINE_BTN} onClick={onBack}>Cancel</Button>
              <Button className={PRIMARY_BTN} disabled={!canSave} onClick={openConfirm}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save plan"}</Button>
            </div>
          </div>
        </div>
      )}

      <DependencyDialog prompt={prompt} onCancel={() => setPrompt(null)} onConfirm={() => { if (prompt) { setModules(prompt.result); toast({ title: prompt.kind === "enable" ? "Also turned on" : "Also turned off", description: prompt.others.map((k) => k).join(", ") }); } setPrompt(null); }} />
      <ServerDependencyDialog prompt={serverPrompt} onCancel={() => setServerPrompt(null)} onChoose={(c) => { if (serverPrompt) setModules(applyServerPrompt(modules, serverPrompt, c)); setServerPrompt(null); }} />

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className={`${DIALOG} max-w-xl max-h-[90vh] overflow-y-auto`}>
          <DialogHeader>
            <DialogTitle>Save changes to this plan?</DialogTitle>
            <DialogDescription className="text-gray-300">{firmWord(impact?.firmCount ?? plan?.firmCount ?? 0)} use{(impact?.firmCount ?? plan?.firmCount ?? 0) === 1 ? "s" : ""} this plan.</DialogDescription>
          </DialogHeader>
          <DiffList items={[...(nameChanged ? [{ id: "name", kind: "plan" as const, label: "Plan name", from: plan!.name, to: name.trim() }] : []), ...changes]} />
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium text-white">When you save</legend>
            <RadioGroup value={applyTo} onValueChange={(v) => setApplyTo(v as PlanApplyTo)} className="gap-3">
              <div className="flex items-start gap-2"><RadioGroupItem id="ap-new" value="new-only" className="mt-1 border-gray-400" /><Label htmlFor="ap-new" className="text-white"><span className="block">Only apply to new firms</span><span className="block text-xs font-normal text-gray-400">{impactText.newOnly}</span></Label></div>
              <div className="flex items-start gap-2"><RadioGroupItem id="ap-all" value="firms-on-template" className="mt-1 border-gray-400" /><Label htmlFor="ap-all" className="text-white"><span className="block">Update firms on this template</span>
                <span className="block text-xs font-normal text-gray-400">{impact ? `${firmWord(impact.firmsAffected)} will change. ${impact.firmsSkippedItems.length ? `${firmWord(impact.firmsSkippedItems.length)} keep their overridden items: ${impact.firmsSkippedItems.map((s) => s.name).join(", ")}.` : "No overrides in the way."}` : impactText.update}</span></Label></div>
            </RadioGroup>
          </fieldset>
          <div className="space-y-1"><Label htmlFor="plan-note" className="text-white">Note (optional)</Label><Input id="plan-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why are you changing this?" className={INPUT} /></div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" className={OUTLINE_BTN} onClick={() => setConfirmOpen(false)}>Keep editing</Button>
            <Button className={PRIMARY_BTN} disabled={saving} onClick={save}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save plan"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <AlertDialogContent className={DIALOG}>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {plan?.name}?</AlertDialogTitle>
            <AlertDialogDescription className="text-gray-300">{firmWord(plan?.firmCount ?? 0)} stay on it. It cannot be given to new firms until you restore it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={OUTLINE_BTN}>Cancel</AlertDialogCancel>
            <AlertDialogAction className={PRIMARY_BTN} onClick={() => setArchived(true)}>Archive</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {locked && <p className="sr-only"><Lock aria-hidden /> Locked</p>}
    </div>
  );
}
