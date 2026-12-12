"use client";
// Add-on or upgrade key = re-issue (US-016). Edits the current version as a draft, shows what is added and what is taken away,
// and refuses to take anything away without an explicit confirmation (server: 409 REDUCTION_NOT_CONFIRMED).

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { LimitsEditor } from "../limits-editor";
import { MasterAdminApiError, isDependencyError } from "../errors";
import { applyServerPrompt, dependencyErrorToPrompt, formatDay, limitLabel, moduleName, planToggle, type DependencyPrompt, type ServerDependencyPrompt } from "../logic";
import { ModuleChecklist } from "../module-checklist";
import { DependencyDialog, ErrorBlock, LoadingBlock, Notice, ServerDependencyDialog } from "../shared";
import { CARD, INPUT, MUTED, OUTLINE_BTN, PRIMARY_BTN } from "../styles";
import type { DependencyErrorBody, LimitKey, ModuleKey } from "../types";
import { useLoad } from "../use-load";
import { PasswordField } from "./password-field";
import { downloadName, isReductionNotConfirmed, isSigningKeyMissing, licenseAdminApi, reductionsOf } from "./api";
import { DomainsInput } from "./domains-input";
import { KeyBox } from "./key-box";
import { buildReissueBody, currentVersion, draftFromPayload, findAdditions, findReductions, hasChanges, issueErrorText, reductionText, versionLine, type ReissueDraft } from "./logic";
import { SigningKeyNotice } from "./signing-notice";
import type { IssueResult, LicenseDetail, Reduction } from "./types";

export function Addon({ initialLid, signingMissing, onSigningMissing, onIssued }: { initialLid: string | null; signingMissing: boolean; onSigningMissing: () => void; onIssued: () => void }) {
  const list = useLoad(() => licenseAdminApi.list(), "addon-list");
  const [lid, setLid] = useState<string>(initialLid ?? "");
  const [seenLid, setSeenLid] = useState(initialLid);
  if (seenLid !== initialLid) { setSeenLid(initialLid); if (initialLid) setLid(initialLid); }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="ad-lid" className="text-white">License</Label>
        {list.error ? <ErrorBlock message="Could not load the licenses. Try again." onRetry={list.reload} /> : (
          <select id="ad-lid" value={lid} onChange={(e) => setLid(e.target.value)} className={`h-10 w-full rounded-md border px-3 text-sm sm:max-w-md ${INPUT}`}>
            <option value="">{list.loading ? "Loading..." : "Choose a license"}</option>
            {(list.data ?? []).filter((l) => l.status === "active").map((l) => <option key={l.lid} value={l.lid}>{l.lid}: {l.firmLegalName}</option>)}
          </select>
        )}
      </div>
      {lid && <Editor key={lid} lid={lid} signingMissing={signingMissing} onSigningMissing={onSigningMissing} onIssued={onIssued} />}
    </div>
  );
}

function Editor({ lid, signingMissing, onSigningMissing, onIssued }: { lid: string; signingMissing: boolean; onSigningMissing: () => void; onIssued: () => void }) {
  const { data, loading, error, reload } = useLoad(() => licenseAdminApi.get(lid), `addon-${lid}`);
  if (loading && !data) return <LoadingBlock />;
  if (error || !data) return <ErrorBlock message="Could not load this license. Nothing was changed. Try again." onRetry={reload} />;
  return <Draft detail={data} signingMissing={signingMissing} onSigningMissing={onSigningMissing} onIssued={onIssued} onReload={reload} />;
}

function Draft({ detail, signingMissing, onSigningMissing, onIssued, onReload }: { detail: LicenseDetail; signingMissing: boolean; onSigningMissing: () => void; onIssued: () => void; onReload: () => void }) {
  const { toast } = useToast();
  const cur = currentVersion(detail);
  const before = cur.payload;
  const [d, setD] = useState<ReissueDraft>(() => draftFromPayload(before));
  const [confirmReduce, setConfirmReduce] = useState(false);
  const [password, setPassword] = useState("");
  const [serverReduced, setServerReduced] = useState<Reduction[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<IssueResult | null>(null);
  const [prompt, setPrompt] = useState<DependencyPrompt | null>(null);
  const [serverPrompt, setServerPrompt] = useState<ServerDependencyPrompt | null>(null);
  const set = <K extends keyof ReissueDraft>(k: K, v: ReissueDraft[K]) => { setD((x) => ({ ...x, [k]: v })); setConfirmReduce(false); setServerReduced([]); };

  const reductions = findReductions(before, d);
  const additions = findAdditions(before, d);
  const body = buildReissueBody(before, d, confirmReduce);
  const changed = hasChanges(body);
  const shown = reductions.length ? reductions : serverReduced;
  const dateBad = !/^\d{4}-\d{2}-\d{2}$/.test(d.updatesUntil);

  function toggle(k: ModuleKey, on: boolean) {
    const r = planToggle(d.modules, k, on);
    if (r.prompt) setPrompt(r.prompt); else set("modules", r.result);
  }

  async function submit() {
    setBusy(true); setProblem(null);
    try {
      const r = await licenseAdminApi.reissue(detail.lid, body, password);
      setResult(r);
      toast({ title: `Version ${r.seq} created`, description: "It was written to the audit log." });
      onIssued();
    } catch (e) {
      if (isSigningKeyMissing(e)) onSigningMissing();
      else if (isReductionNotConfirmed(e)) { setServerReduced(reductionsOf(e as MasterAdminApiError)); setConfirmReduce(false); setProblem("This change takes features away. Tick the box to confirm, then create the key again."); }
      else if (isDependencyError(e)) setServerPrompt(dependencyErrorToPrompt((e as MasterAdminApiError).body as DependencyErrorBody));
      else { setProblem(issueErrorText(e)); if (e instanceof MasterAdminApiError && e.code === "VERSION_CONFLICT") onReload(); }
    } finally { setBusy(false); setPassword(""); }
  }

  if (result) {
    return (
      <div className="space-y-4">
        <Notice title={`Version ${result.seq} of ${result.lid} was created.`}>The old key stays valid until the new one is pasted on the firm&apos;s License page.</Notice>
        <Card className={CARD}><CardContent className="pt-6">
          <KeyBox id="addon-key" label="Add-on license key" text={result.licenseText} copyLabel="Copy key" download={{ filename: downloadName(result.lid, result.seq), label: "Download .lic file" }} />
        </CardContent></Card>
        {result.reduced && result.reduced.length > 0 && (
          <Notice tone="warning" title="This version took features away.">{result.reduced.map(reductionText).join(". ")}.</Notice>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Notice title={`Current: version ${cur.seq} for ${detail.firm.legalName}`}>
        {before.modules.length} modules on, updates until {formatDay(before.updatesUntil)}, domains {detail.domains.join(", ")}. Change anything below; only your changes go into the new version.
      </Notice>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">Modules</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {additions.modules.length > 0 && <p className="text-sm text-green-300">New: {additions.modules.map(moduleName).join(", ")}</p>}
          <ModuleChecklist modules={d.modules} onToggle={toggle} />
        </CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">Limits</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {additions.limits.length > 0 && <p className="text-sm text-green-300">Raised: {additions.limits.map((l) => `${limitLabel(l.key)} from ${l.from}`).join(", ")}</p>}
          <LimitsEditor limits={d.limits} base={before.limits} onChange={(k: LimitKey, v) => set("limits", { ...d.limits, [k]: v })} />
        </CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">Other changes</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="ad-updates" className="text-white">Updates included until</Label>
            <Input id="ad-updates" type="date" value={d.updatesUntil} onChange={(e) => set("updatesUntil", e.target.value)} className={`${INPUT} sm:w-56`} aria-invalid={dateBad} />
          </div>
          <div className="flex items-center gap-3">
            <Checkbox id="ad-white" checked={d.whiteLabel} onCheckedChange={(c) => set("whiteLabel", c === true)} className="border-gray-400" />
            <label htmlFor="ad-white" className="text-sm text-white">White-label (hide &apos;Powered by SmartCare&apos;)</label>
          </div>
          <DomainsInput id="ad-domains" domains={d.domains} onChange={(x) => set("domains", x)} error={d.domains.length === 0 ? "Add at least one domain." : null}
            help="Changing the domain makes the old key stop working on the old address once the new key is pasted." />
          <div className="space-y-1.5">
            <Label htmlFor="ad-note" className="text-white">Internal note</Label>
            <textarea id="ad-note" value={d.note} onChange={(e) => set("note", e.target.value)} rows={2} maxLength={1000} className={`w-full rounded-md border p-2 text-sm ${INPUT}`} />
          </div>
        </CardContent>
      </Card>

      {shown.length > 0 && (
        <div role="alert" className="space-y-2 rounded-md border border-yellow-700 bg-yellow-950/40 p-3 text-sm text-yellow-100">
          <p className="font-medium">This lowers what the firm already has. Reducing a license is unusual. Confirm with the firm first.</p>
          <p>The firm keeps its current key. Going back to it is only detected if this license has revocation checking on, and even then it only shows a warning. Reductions rely on your contract.</p>
          <ul className="list-disc pl-5">{shown.map((r, i) => <li key={`${r.kind}-${r.key}-${i}`}>{reductionText(r)}</li>)}</ul>
          <div className="flex items-start gap-2">
            <Checkbox id="ad-reduce" checked={confirmReduce} onCheckedChange={(c) => setConfirmReduce(c === true)} className="mt-0.5 border-yellow-300" />
            <label htmlFor="ad-reduce">I understand this version takes these away and I have checked with the firm.</label>
          </div>
        </div>
      )}

      {signingMissing && <SigningKeyNotice />}
      <PasswordField id="ad-pw" value={password} onChange={setPassword} />
      {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-gray-700 bg-gray-900/95 py-3">
        <p className={`text-sm ${MUTED}`}>{versionLine(additions, cur.seq + 1)}{reductions.length ? ` It also removes ${reductions.length} thing${reductions.length === 1 ? "" : "s"}.` : ""}</p>
        <Button className={PRIMARY_BTN} onClick={submit} disabled={busy || signingMissing || !password || !changed || dateBad || d.domains.length === 0 || (shown.length > 0 && !confirmReduce)}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{busy ? "Creating..." : "Create add-on key"}
        </Button>
        <Button variant="outline" className={OUTLINE_BTN} onClick={() => { setD(draftFromPayload(before)); setConfirmReduce(false); setProblem(null); }} disabled={busy}>Reset</Button>
      </div>

      <DependencyDialog prompt={prompt} onCancel={() => setPrompt(null)} onConfirm={() => { if (prompt) set("modules", prompt.result); setPrompt(null); }} />
      <ServerDependencyDialog prompt={serverPrompt} onCancel={() => setServerPrompt(null)} onChoose={(c) => { if (serverPrompt) set("modules", applyServerPrompt(d.modules, serverPrompt, c)); setServerPrompt(null); }} />
    </div>
  );
}
