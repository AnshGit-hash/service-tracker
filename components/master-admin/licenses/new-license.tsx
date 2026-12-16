"use client";
// New license: form (5 cards) -> summary -> result (DESIGN 5.3). Dependency rules run client-side; the server stays the source of truth.

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi } from "../api";
import { isDependencyError, MasterAdminApiError } from "../errors";
import { applyServerPrompt, dependencyErrorToPrompt, planToggle, type DependencyPrompt, type ServerDependencyPrompt } from "../logic";
import { LimitsEditor } from "../limits-editor";
import { ModuleChecklist } from "../module-checklist";
import { DependencyDialog, Notice, ServerDependencyDialog } from "../shared";
import { CARD, INPUT, MUTED, OUTLINE_BTN, PRIMARY_BTN, SWITCH } from "../styles";
import type { LimitKey, ModuleKey, PlanTemplate } from "../types";
import { downloadName, isSigningKeyMissing, licenseAdminApi } from "./api";
import { DomainsInput } from "./domains-input";
import { KeyBox } from "./key-box";
import { PasswordField } from "./password-field";
import { buildIssueBody, emptyForm, issueErrorText, noModules, unlimited, validateForm, type IssueForm } from "./logic";
import { SigningKeyNotice } from "./signing-notice";
import { SummaryCard } from "./summary-card";
import type { DependencyErrorBody } from "../types";
import type { IssueResult, Summary } from "./types";

type Stage = "form" | "summary" | "result";

function FieldBox({ id, label, error, help, children }: { id: string; label: string; error?: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-white">{label}</Label>
      {children}
      {error ? <p id={`${id}-err`} role="alert" className="text-xs text-red-400">{error}</p> : help ? <p className={`text-xs ${MUTED}`}>{help}</p> : null}
    </div>
  );
}

export function NewLicense({ signingMissing, onSigningMissing, onIssued, onGoRegister }: {
  signingMissing: boolean; onSigningMissing: () => void; onIssued: () => void; onGoRegister: () => void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState<IssueForm>(() => emptyForm());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<Stage>("form");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [result, setResult] = useState<IssueResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<DependencyPrompt | null>(null);
  const [serverPrompt, setServerPrompt] = useState<ServerDependencyPrompt | null>(null);
  const [plans, setPlans] = useState<PlanTemplate[]>([]);
  const [startFrom, setStartFrom] = useState("none");
  const topRef = useRef<HTMLHeadingElement>(null);
  const set = <K extends keyof IssueForm>(k: K, v: IssueForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  // Start-from list and the saved support contact. Both are conveniences: a failure just leaves them empty.
  useEffect(() => {
    let live = true;
    masterAdminApi.listPlans().then((p) => live && setPlans(p.filter((x) => !x.archived))).catch(() => {});
    masterAdminApi.getProvider().then((r) => {
      if (live && r.provider) setForm((f) => (f.providerName ? f : { ...f, providerName: r.provider!.name, providerEmail: r.provider!.email ?? "", providerPhone: r.provider!.phone ?? "" }));
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  function applyStart(key: string) {
    setStartFrom(key);
    const p = plans.find((x) => x.key === key);
    setForm((f) => ({ ...f, modules: p ? { ...p.modules } : noModules(), limits: p ? { ...p.limits } : unlimited() }));
  }
  function toggle(k: ModuleKey, on: boolean) {
    const r = planToggle(form.modules, k, on);
    if (r.prompt) setPrompt(r.prompt); else set("modules", r.result);
  }

  async function review() {
    const e = validateForm(form);
    setErrors(e);
    setProblem(null);
    if (Object.keys(e).length) { setProblem("Some fields need attention. They are marked below."); return; }
    setBusy(true);
    try {
      setSummary(await licenseAdminApi.preview(buildIssueBody(form)));
      setStage("summary");
      topRef.current?.focus();
    } catch (err) {
      if (isDependencyError(err)) setServerPrompt(dependencyErrorToPrompt(err.body as DependencyErrorBody));
      else if (err instanceof MasterAdminApiError && err.fields) {
        const fe: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.fields)) fe[k.replace(/^firm\./, "")] = v;
        setErrors(fe);
        setProblem(issueErrorText(err));
      } else setProblem(issueErrorText(err));
    } finally { setBusy(false); }
  }

  async function create() {
    setBusy(true);
    setProblem(null);
    const started = Date.now();
    try {
      const r = await licenseAdminApi.issue(buildIssueBody(form), password);
      const wait = 700 - (Date.now() - started);
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      setResult(r);
      setStage("result");
      onIssued();
    } catch (err) {
      if (isSigningKeyMissing(err)) onSigningMissing();
      else setProblem(err instanceof MasterAdminApiError && err.code ? issueErrorText(err) : "Could not create the key. Nothing was saved. Try again.");
    } finally { setBusy(false); setPassword(""); }
  }

  function reset() {
    setForm(emptyForm()); setStartFrom("none"); setSummary(null); setResult(null); setErrors({}); setProblem(null); setStage("form");
    toast({ title: "Ready for a new license" });
  }

  if (stage === "result" && result) {
    return (
      <div className="space-y-4">
        <Notice title={`License created: ${result.lid} (version ${result.seq}).`}>It was added to Issued licenses and the audit log.</Notice>
        <Card className={CARD}><CardContent className="pt-6">
          <KeyBox id="new-key-text" label="License key" text={result.licenseText} copyLabel="Copy key"
            download={{ filename: downloadName(result.lid, result.seq), label: "Download .lic file" }}
            help="You can download it again any time from Issued licenses." />
        </CardContent></Card>
        <Card className={CARD}>
          <CardHeader><CardTitle className="text-base">What to tell the firm</CardTitle></CardHeader>
          <CardContent className="text-sm text-gray-300">
            <ol className="list-decimal space-y-1 pl-5">
              <li>Install the software on {result.summary.domains.join(", ")}.</li>
              <li>Open it and paste the key when asked.</li>
              <li>Follow the setup steps (about 15 minutes). They also need the one-time setup code the install shows.</li>
            </ol>
          </CardContent>
        </Card>
        <div className="flex flex-wrap gap-2">
          <Button className={PRIMARY_BTN} onClick={reset}>Issue another</Button>
          <Button variant="outline" className={OUTLINE_BTN} onClick={onGoRegister}>Go to issued licenses</Button>
        </div>
      </div>
    );
  }

  if (stage === "summary" && summary) {
    return (
      <div className="space-y-4">
        <h2 ref={topRef} tabIndex={-1} className="text-lg font-semibold text-white">Review the license</h2>
        <Notice tone="warning" title="Check this before you make the key.">A key cannot be edited. To change anything later you issue a new version.</Notice>
        <SummaryCard s={summary} />
        {signingMissing && <SigningKeyNotice />}
        <PasswordField id="li-pw" value={password} onChange={setPassword} />
        {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className={OUTLINE_BTN} onClick={() => setStage("form")} disabled={busy}>Back and edit</Button>
          <Button className={PRIMARY_BTN} onClick={create} disabled={busy || signingMissing || !password}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{busy ? "Creating..." : "Create license key"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void review(); }} className="space-y-5" noValidate>
      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">1. Firm</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FieldBox id="li-legal" label="Legal name" error={errors.legalName}><Input id="li-legal" value={form.legalName} onChange={(e) => set("legalName", e.target.value)} className={INPUT} aria-invalid={Boolean(errors.legalName)} autoComplete="off" /></FieldBox>
          <FieldBox id="li-contact" label="Contact person"><Input id="li-contact" value={form.contactName} onChange={(e) => set("contactName", e.target.value)} className={INPUT} autoComplete="off" /></FieldBox>
          <FieldBox id="li-email" label="Contact email" error={errors.email}><Input id="li-email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className={INPUT} aria-invalid={Boolean(errors.email)} autoComplete="off" /></FieldBox>
          <FieldBox id="li-phone" label="Contact phone"><Input id="li-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} className={INPUT} autoComplete="off" /></FieldBox>
          <div className="sm:col-span-2"><FieldBox id="li-address" label="Address"><Input id="li-address" value={form.address} onChange={(e) => set("address", e.target.value)} className={INPUT} autoComplete="off" /></FieldBox></div>
        </CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">2. Where it runs</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-white">Hosting</legend>
            <RadioGroup value={form.hosting} onValueChange={(v) => set("hosting", v as IssueForm["hosting"])} className="gap-2">
              <label className="flex items-center gap-2 text-sm text-gray-200"><RadioGroupItem value="self" id="li-host-self" className="border-gray-400" />On the firm&apos;s own server</label>
              <label className="flex items-center gap-2 text-sm text-gray-200"><RadioGroupItem value="founder" id="li-host-founder" className="border-gray-400" />Hosted by us</label>
            </RadioGroup>
          </fieldset>
          <DomainsInput id="li-domains" domains={form.domains} onChange={(d) => set("domains", d)} error={errors.domains}
            help="The key only works on these addresses. Add a test address now if they need one; changing it later means a new key." />
        </CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">3. Features</CardTitle>
          <CardDescription className="text-gray-400">Multi-firm features (firms list, sign-ups, subscriptions) are always off in a lifetime copy. They are not listed here.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <FieldBox id="li-start" label="Start from">
            <select id="li-start" value={startFrom} onChange={(e) => applyStart(e.target.value)} className={`h-10 w-full rounded-md border px-3 text-sm ${INPUT}`}>
              <option value="none">Nothing</option>
              {plans.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
            </select>
          </FieldBox>
          <ModuleChecklist modules={form.modules} onToggle={toggle} />
        </CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">4. Limits</CardTitle></CardHeader>
        <CardContent><LimitsEditor limits={form.limits} onChange={(k: LimitKey, v) => set("limits", { ...form.limits, [k]: v })} /></CardContent>
      </Card>

      <Card className={CARD}>
        <CardHeader><CardTitle className="text-base">5. Options</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <FieldBox id="li-updates" label="Updates included until" error={errors.updatesUntil} help="After this date the software keeps working; new versions are not provided.">
            <Input id="li-updates" type="date" value={form.updatesUntil} onChange={(e) => set("updatesUntil", e.target.value)} className={`${INPUT} sm:w-56`} aria-invalid={Boolean(errors.updatesUntil)} />
          </FieldBox>
          <div className="flex items-start gap-3">
            <Checkbox id="li-white" checked={form.whiteLabel} onCheckedChange={(c) => set("whiteLabel", c === true)} className="mt-0.5 border-gray-400" />
            <label htmlFor="li-white" className="text-sm text-white">Hide &apos;Powered by SmartCare&apos;<span className={`block text-xs ${MUTED}`}>This is a paid option.</span></label>
          </div>
          <div className="flex items-start gap-3">
            <Switch id="li-revoke" checked={form.revocationCheck} onCheckedChange={(c) => set("revocationCheck", c)} className={SWITCH} />
            <label htmlFor="li-revoke" className="text-sm text-white">Check for revocation online<span className={`block text-xs ${MUTED}`}>On by default: the copy contacts your server about once a month, and keeps working if it cannot connect. If you turn it off, cancelling the license will not reach that copy.</span></label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldBox id="li-warn" label="Warning days" error={errors.warnDays} help="Days an admin banner shows before a license problem locks the copy (0 to 90).">
              <Input id="li-warn" inputMode="numeric" value={form.warnDays} onChange={(e) => set("warnDays", e.target.value)} className={`${INPUT} w-24`} aria-invalid={Boolean(errors.warnDays)} />
            </FieldBox>
            <div className="space-y-2">
              <div className="flex items-center gap-3"><Switch id="li-dir" checked={form.directoryEnabled} onCheckedChange={(c) => set("directoryEnabled", c)} className={SWITCH} /><label htmlFor="li-dir" className="text-sm text-white">Company code for the mobile app</label></div>
              {form.directoryEnabled && (
                <FieldBox id="li-dircode" label="Code (optional)" error={errors.directoryCode} help="Leave blank to generate one. 6 characters, no 0 O 1 I L.">
                  <Input id="li-dircode" value={form.directoryCode} onChange={(e) => set("directoryCode", e.target.value.toUpperCase())} maxLength={6} className={`${INPUT} w-32 font-mono`} aria-invalid={Boolean(errors.directoryCode)} autoComplete="off" />
                </FieldBox>
              )}
            </div>
          </div>
          <fieldset className="space-y-3 rounded-md border border-gray-700 p-3">
            <legend className="px-1 text-sm font-medium text-white">Support contact shown to the firm (optional)</legend>
            <p className={`text-xs ${MUTED}`}>Appears on the firm&apos;s License pages. Only what you enter here is shown; nothing is added for you.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <FieldBox id="li-pname" label="Name" error={errors.providerName}><Input id="li-pname" value={form.providerName} onChange={(e) => set("providerName", e.target.value)} className={INPUT} aria-invalid={Boolean(errors.providerName)} /></FieldBox>
              <FieldBox id="li-pemail" label="Email" error={errors.providerEmail}><Input id="li-pemail" type="email" value={form.providerEmail} onChange={(e) => set("providerEmail", e.target.value)} className={INPUT} aria-invalid={Boolean(errors.providerEmail)} /></FieldBox>
              <FieldBox id="li-pphone" label="Phone"><Input id="li-pphone" type="tel" value={form.providerPhone} onChange={(e) => set("providerPhone", e.target.value)} className={INPUT} /></FieldBox>
            </div>
          </fieldset>
          <FieldBox id="li-notes" label="Internal notes" help="For you only. These are not in the key.">
            <textarea id="li-notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} rows={3} maxLength={1000} className={`w-full rounded-md border p-2 text-sm ${INPUT}`} />
          </FieldBox>
        </CardContent>
      </Card>

      {signingMissing && <SigningKeyNotice />}
      {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-gray-700 bg-gray-900/95 py-3">
        <p className={`text-sm ${MUTED}`}>Next you will see exactly what the key unlocks.</p>
        <Button type="submit" className={PRIMARY_BTN} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}Review license</Button>
      </div>

      <DependencyDialog prompt={prompt} onCancel={() => setPrompt(null)} onConfirm={() => { if (prompt) set("modules", prompt.result); setPrompt(null); }} />
      <ServerDependencyDialog prompt={serverPrompt} onCancel={() => setServerPrompt(null)} onChoose={(c) => { if (serverPrompt) set("modules", applyServerPrompt(form.modules, serverPrompt, c)); setServerPrompt(null); }} />
    </form>
  );
}
