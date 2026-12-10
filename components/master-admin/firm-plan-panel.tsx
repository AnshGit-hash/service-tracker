"use client";
// Firm detail "Plan and features" (DESIGN 5.2): access state, plan + end date, 20 switches, limits + usage,
// change history, sticky "Review and save" with a confirm dialog listing old -> new.

import { useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi, downloadText } from "./api";
import { errorMessage, isConflict, isDependencyError, type MasterAdminApiError } from "./errors";
import { LimitsEditor } from "./limits-editor";
import {
  accessMessage, actorName, applyServerPrompt, buildEntitlementsPatch, dependencyErrorToPrompt, describeAuditChange, diffSnapshots, formatDay, formatWhen,
  PLAN_APPLIED_TWEAKS_FAILED, overLimitText, overLimitWarnings, overrideMarkers, overrideSummary, planToggle, templateBaseOf, type DependencyPrompt, type ServerDependencyPrompt, type TemplateBase,
} from "./logic";
import { ModuleChecklist } from "./module-checklist";
import { LifecycleField } from "./plan-editor";
import { RenewalDialog } from "./renewal-dialog";
import { DependencyDialog, DiffList, EmptyBlock, ErrorBlock, LoadingBlock, Notice, ServerDependencyDialog, StateChip } from "./shared";
import { CARD, DIALOG, INPUT, OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import { useLoad } from "./use-load";
import type { AccessInfo, DependencyErrorBody, FirmEntitlements, LimitKey, LimitMap, Lifecycle, ModuleFlagMap, ModuleKey, PlanTemplate } from "./types";

interface Props {
  firm: { id: string; name: string };
  /** Called after anything was saved so the firm list refreshes. */
  onChanged: () => void;
}

interface Draft { templateKey: string; modules: ModuleFlagMap; limits: LimitMap; lifecycle: Lifecycle }

const STEPS: { state: AccessInfo["state"]; label: string }[] = [
  { state: "active", label: "Active" }, { state: "grace", label: "Grace" }, { state: "readOnly", label: "Read-only" }, { state: "blocked", label: "Blocked" },
];

function StateTrack({ access, lifecycle }: { access: AccessInfo; lifecycle: Lifecycle }) {
  const detail: Record<string, string> = {
    active: access.expiresOn ? `Until ${formatDay(access.expiresOn)}` : "No end date",
    grace: access.graceEndsOn ? `${lifecycle.graceDays} days, to ${formatDay(access.graceEndsOn)}` : `${lifecycle.graceDays} days`,
    readOnly: access.readOnlyEndsOn ? `${lifecycle.readOnlyDays} days, to ${formatDay(access.readOnlyEndsOn)}` : `${lifecycle.readOnlyDays} days`,
    blocked: access.readOnlyEndsOn ? `After ${formatDay(access.readOnlyEndsOn)}` : "Never, without an end date",
  };
  return (
    <ol className="grid gap-2 sm:grid-cols-4" aria-label="Access state">
      {STEPS.map((s) => {
        const current = s.state === access.state;
        return (
          <li key={s.state} aria-current={current ? "step" : undefined} className={`rounded-md border p-3 text-sm ${current ? "border-red-500 bg-red-950/30" : "border-gray-700"}`}>
            <div className="font-medium text-white">{s.label}{current && <span className="text-red-300"> (now)</span>}</div>
            <div className="text-xs text-gray-400">{detail[s.state]}</div>
          </li>
        );
      })}
    </ol>
  );
}

function ChangeHistory({ firmId, refreshKey }: { firmId: string; refreshKey: number }) {
  const { toast } = useToast();
  const { data, loading, error, reload } = useLoad(() => masterAdminApi.audit({ firmId, limit: 20 }), `${firmId}-${refreshKey}`);
  const [exporting, setExporting] = useState(false);
  async function exportCsv() {
    setExporting(true);
    try { downloadText("change-history.csv", await masterAdminApi.auditCsv({ firmId })); }
    catch (e) { toast({ title: "Could not export", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); }
    finally { setExporting(false); }
  }
  return (
    <Card className={CARD}>
      <CardHeader className="flex flex-row items-center gap-3 space-y-0">
        <CardTitle className="text-base">Change history</CardTitle>
        <span className="text-xs text-gray-400">Read-only. Kept for 2 years.</span>
        <Button size="sm" variant="outline" className={`ml-auto ${OUTLINE_BTN}`} onClick={exportCsv} disabled={exporting}>{exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Export CSV"}</Button>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {loading && !data ? <LoadingBlock rows={3} /> : error && !data ? <ErrorBlock message="Could not load the change history." onRetry={reload} /> : data && data.items.length === 0 ? <EmptyBlock>No changes recorded for this firm yet.</EmptyBlock> : (
          <Table>
            <TableHeader><TableRow className="border-gray-700 hover:bg-transparent">{["When", "Who", "What changed", "Note"].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {data?.items.map((e) => (
                <TableRow key={e.id} className="border-gray-700 hover:bg-gray-700/40">
                  <TableCell className="whitespace-nowrap text-gray-300">{formatWhen(e.at)}</TableCell>
                  <TableCell className="text-gray-300">{actorName(e.actor)}</TableCell>
                  <TableCell className="text-white">{describeAuditChange(e)}</TableCell>
                  <TableCell className="text-gray-400">{e.note ?? ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function FirmPlanPanel({ firm, onChanged }: Props) {
  const { toast } = useToast();
  const [version, setVersion] = useState(0);
  const { data, loading, error, reload, setData } = useLoad(
    async () => { const [ent, plans] = await Promise.all([masterAdminApi.getEntitlements(firm.id), masterAdminApi.listPlans()]); return { ent, plans }; },
    `${firm.id}`,
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [prompt, setPrompt] = useState<DependencyPrompt | null>(null);
  const [serverPrompt, setServerPrompt] = useState<ServerDependencyPrompt | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [renewOpen, setRenewOpen] = useState(false);
  const [note, setNote] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);

  const ent = data?.ent ?? null;
  const plans = useMemo(() => data?.plans ?? [], [data]);

  const entKey = ent ? `${ent.firmId}:${ent.version}` : "";
  const [seenEntKey, setSeenEntKey] = useState("");
  if (ent && seenEntKey !== entKey) {
    setSeenEntKey(entKey);
    setDraft({ templateKey: ent.plan.templateKey, modules: ent.modules, limits: ent.limits, lifecycle: ent.lifecycle });
  }

  const selectedPlan: PlanTemplate | undefined = plans.find((p) => p.key === draft?.templateKey);
  const base: TemplateBase | null = useMemo(() => {
    if (!ent || !draft) return null;
    if (draft.templateKey === ent.plan.templateKey) return templateBaseOf(ent, plans.find((p) => p.key === ent.plan.templateKey)?.lifecycle);
    return selectedPlan ? { modules: selectedPlan.modules, limits: selectedPlan.limits, lifecycle: selectedPlan.lifecycle } : null;
  }, [ent, draft, plans, selectedPlan]);

  const changes = useMemo(() => (ent && draft ? diffSnapshots(
    { templateKey: ent.plan.templateKey, templateName: ent.plan.name, modules: ent.modules, limits: ent.limits, lifecycle: ent.lifecycle },
    { templateKey: draft.templateKey, templateName: selectedPlan?.name, modules: draft.modules, limits: draft.limits, lifecycle: draft.lifecycle },
  ) : []), [ent, draft, selectedPlan]);
  const markers = useMemo(() => (draft && base ? overrideMarkers(draft, base) : null), [draft, base]);
  const overs = useMemo(() => (ent && draft ? overLimitWarnings(draft.limits, ent.usage) : []), [ent, draft]);

  if (loading && !data) return <LoadingBlock rows={6} />;
  if (error && !data) return <ErrorBlock message="Could not load this firm's plan. Nothing was changed. Try again." onRetry={reload} />;
  if (!ent || !draft || !base || !markers) return null;
  const current = ent;
  const d = draft;
  const planName = selectedPlan?.name ?? current.plan.name;

  const toggle = (k: ModuleKey, on: boolean) => {
    const r = planToggle(d.modules, k, on);
    if (r.prompt) setPrompt(r.prompt); else setDraft({ ...d, modules: r.result });
  };

  function chooseTemplate(key: string) {
    const p = plans.find((x) => x.key === key);
    if (!p) return;
    setDraft({ templateKey: key, modules: { ...p.modules }, limits: { ...p.limits }, lifecycle: { ...p.lifecycle } });
    toast({ title: "Plan applied", description: `Features and limits now match ${p.name}. Review before saving.` });
  }

  async function save() {
    setSaving(true); setConflict(false);
    let planApplied = false;
    try {
      let working: FirmEntitlements = current;
      let workingBase = base!;
      const extras = { note, internalNote };
      if (d.templateKey !== current.plan.templateKey) {
        working = await masterAdminApi.applyTemplate(firm.id, { templateKey: d.templateKey, clearOverrides: true, note: note.trim() || undefined });
        planApplied = true;
        workingBase = templateBaseOf(working, selectedPlan?.lifecycle);
      }
      const patch = buildEntitlementsPatch(working, d, workingBase, extras);
      if (patch) working = await masterAdminApi.putEntitlements(firm.id, patch);
      setData({ ent: working, plans });
      setConfirmOpen(false); setNote(""); setInternalNote("");
      setVersion((v) => v + 1);
      onChanged();
      toast({ title: "Saved", description: "The firm sees the change within 60 seconds." });
    } catch (e) {
      setConfirmOpen(false);
      if (planApplied) {
        // Call 1 (apply-template) went through, call 2 (tweaks) did not: say so and show what the server holds now.
        toast({ title: "Plan applied, other changes not saved", description: `${PLAN_APPLIED_TWEAKS_FAILED} (${errorMessage(e)})`, variant: "destructive" });
        setNote(""); setInternalNote("");
        setVersion((v) => v + 1);
        onChanged();
        reload();
      } else if (isConflict(e)) setConflict(true);
      else if (isDependencyError(e)) setServerPrompt(dependencyErrorToPrompt((e as MasterAdminApiError).body as DependencyErrorBody));
      else toast({ title: "Could not save. Nothing was changed.", description: errorMessage(e), variant: "destructive" });
    } finally { setSaving(false); }
  }

  const dirty = changes.length;
  const selectable = plans.filter((p) => !p.archived || p.key === current.plan.templateKey);

  return (
    <div className="space-y-6">
      <Card className={CARD}>
        <CardHeader className="flex flex-row flex-wrap items-center gap-3 space-y-0">
          <CardTitle className="text-base">Access state</CardTitle>
          <StateChip state={current.access.state} />
          <span className="text-xs text-gray-400">Worked out from the end date. Times are end of day, India time.</span>
          <Button size="sm" variant="outline" className={`ml-auto ${OUTLINE_BTN}`} onClick={() => setRenewOpen(true)}>Renew or change end date</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <StateTrack access={current.access} lifecycle={current.lifecycle} />
          <p className="text-sm text-gray-200">{accessMessage(current.access)}</p>
          {current.access.state !== "active" && <Notice tone="warning" title="Setting a new end date in the future makes this firm Active again straight away.">Staff the firm switched off on purpose stay switched off.</Notice>}
        </CardContent>
      </Card>

      {conflict && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-yellow-700 bg-yellow-950/40 p-3 text-sm text-yellow-100">
          <span className="flex-1">This firm was changed by someone else a moment ago. Reload to see the latest.</span>
          <Button size="sm" variant="outline" className={OUTLINE_BTN} onClick={() => { setConflict(false); reload(); }}><RefreshCw className="h-4 w-4 mr-2" />Reload</Button>
        </div>
      )}

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">Plan</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="firm-plan" className="text-white">Plan</Label>
            <Select value={d.templateKey} onValueChange={chooseTemplate}>
              <SelectTrigger id="firm-plan" className={INPUT}><SelectValue /></SelectTrigger>
              <SelectContent className="bg-gray-800 border-gray-600 text-white">{selectable.map((p) => <SelectItem key={p.key} value={p.key}>{p.name}{p.archived ? " (archived)" : ""}</SelectItem>)}</SelectContent>
            </Select>
            <p className="text-xs text-gray-400" aria-live="polite">{overrideSummary(planName, markers.count)}</p>
          </div>
          <div className="space-y-1">
            <Label className="text-white">Plan ends on</Label>
            <p className="text-sm text-gray-200">{current.access.expiresOn ? formatDay(current.access.expiresOn) : "No end date"}</p>
            <p className="text-xs text-gray-400">Changed with Renew, above.</p>
          </div>
          <div className="space-y-1">
            <Label className="text-white">Reset</Label>
            <div><Button variant="outline" className={OUTLINE_BTN} disabled={markers.count === 0} onClick={() => setDraft({ ...d, modules: { ...base.modules }, limits: { ...base.limits }, lifecycle: { ...base.lifecycle } })}><RefreshCw className="h-4 w-4 mr-2" />Reset to template</Button></div>
            <p className="text-xs text-gray-400">Removes every override on this firm.</p>
          </div>
          <div className="md:col-span-3 grid gap-4 sm:grid-cols-2 max-w-xl">
            <LifecycleField id="fp-grace" label="Grace days" help={`Plan: ${base.lifecycle.graceDays}`} value={d.lifecycle.graceDays} onChange={(n) => setDraft({ ...d, lifecycle: { ...d.lifecycle, graceDays: n } })} />
            <LifecycleField id="fp-ro" label="Read-only days" help={`Plan: ${base.lifecycle.readOnlyDays}`} value={d.lifecycle.readOnlyDays} onChange={(n) => setDraft({ ...d, lifecycle: { ...d.lifecycle, readOnlyDays: n } })} />
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="fp-feat" className="space-y-3">
        <div className="flex items-center gap-3"><h3 id="fp-feat" className="text-lg font-semibold text-white">Features</h3>
          {markers.modules.length > 0 && <Badge className="bg-yellow-700 text-white">{markers.modules.length} {markers.modules.length === 1 ? "override" : "overrides"}</Badge>}
          <span className="ml-auto text-xs text-gray-400">Rows marked Differs from plan are overrides.</span></div>
        <ModuleChecklist modules={d.modules} base={base.modules} onToggle={toggle} />
      </section>

      <section aria-labelledby="fp-lim" className="space-y-3">
        <h3 id="fp-lim" className="text-lg font-semibold text-white">Limits and usage</h3>
        <LimitsEditor limits={d.limits} base={base.limits} usage={current.usage} onChange={(k: LimitKey, v) => setDraft({ ...d, limits: { ...d.limits, [k]: v } })} />
        <p className="text-xs text-gray-400">A limit set below current use is allowed. The firm is then over its limit: nothing is deleted, but it cannot add more until it is under again.</p>
      </section>

      <ChangeHistory firmId={firm.id} refreshKey={version} />

      <div className="sticky bottom-0 z-10 -mx-1 rounded-md border border-gray-700 bg-gray-800 px-4 py-3 shadow-lg">
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-300" aria-live="polite">{dirty === 0 ? "No changes yet." : `${dirty} unsaved ${dirty === 1 ? "change" : "changes"}`}</span>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" className={OUTLINE_BTN} disabled={dirty === 0} onClick={() => setDraft({ templateKey: current.plan.templateKey, modules: current.modules, limits: current.limits, lifecycle: current.lifecycle })}>Discard</Button>
            <Button className={PRIMARY_BTN} disabled={dirty === 0} onClick={() => setConfirmOpen(true)}>Review and save</Button>
          </div>
        </div>
      </div>

      <DependencyDialog prompt={prompt} onCancel={() => setPrompt(null)} onConfirm={() => { if (prompt) { setDraft({ ...d, modules: prompt.result }); toast({ title: prompt.kind === "enable" ? "Also turned on" : "Also turned off", description: prompt.others.map((k) => k).join(", ") }); } setPrompt(null); }} />
      <ServerDependencyDialog prompt={serverPrompt} onCancel={() => setServerPrompt(null)} onChoose={(c) => { if (serverPrompt) setDraft({ ...d, modules: applyServerPrompt(d.modules, serverPrompt, c) }); setServerPrompt(null); }} />
      <RenewalDialog firm={firm} lifecycle={current.lifecycle} open={renewOpen} onOpenChange={setRenewOpen} onRenewed={() => { reload(); setVersion((v) => v + 1); onChanged(); }} />

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className={`${DIALOG} max-w-xl max-h-[90vh] overflow-y-auto`}>
          <DialogHeader><DialogTitle>Save these changes for {firm.name}?</DialogTitle><DialogDescription className="sr-only">Review every change before saving.</DialogDescription></DialogHeader>
          <DiffList items={changes} />
          <Notice>Takes effect for the firm&apos;s users within 60 seconds. Nothing is deleted. Turned-off modules keep their data and come back if you turn them on again.</Notice>
          {overs.length > 0 && <Notice tone="warning" title="Over limit after saving">{overs.map(overLimitText).join("; ")}. The firm keeps its records but cannot add more.</Notice>}
          <div className="space-y-1"><Label htmlFor="fp-note" className="text-white">Note (optional)</Label><Input id="fp-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why are you changing this?" className={INPUT} /></div>
          <div className="space-y-1"><Label htmlFor="fp-inote" className="text-white">Internal note (optional)</Label><Input id="fp-inote" value={internalNote} onChange={(e) => setInternalNote(e.target.value)} placeholder="Only you see this" className={INPUT} /></div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" className={OUTLINE_BTN} onClick={() => setConfirmOpen(false)}>Keep editing</Button>
            <Button className={PRIMARY_BTN} disabled={saving} onClick={save}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm and save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
