"use client";

// components/license/wizard.tsx: first-run setup wizard (US-013, DESIGN 5.5, ARCHITECTURE P2.11.2).
// 7 steps: license, web address, owner login, firm, connections, health check, done. Every call carries X-Setup-Code.
// After completion the server answers 404 to /api/setup/*, and this page sends the visitor to sign in.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { effectiveSecure } from "@/components/owner/logic";
import { ownerSetupBody, setupApi, signInPath, type ApiResult, type HealthCheck, type SetupLicense, type SetupState } from "./api";
import {
  canComplete, canEnterStep, firstOpenStep, formatYmd, LOGO_TOO_BIG, MAX_LOGO_BYTES, MIN_PASSWORD, moduleLists, limitName, passwordProblem,
  passwordStrength, reasonCopy, STEP_LABEL, stillToDo, updatesEnded, WIZARD_STEPS, wizardUpdatesNote, type WizardStep,
} from "./messages";
import { Card, Field, FOCUS, inputCls, keyBoxCls, Notice, Page, Spinner } from "./ui";

const CODE_KEY = "setup_code";
const primary = "bg-red-600 hover:bg-red-700 text-white min-h-[44px]";
const secondary = "border-gray-500 bg-transparent text-white hover:bg-gray-700 min-h-[44px]";

interface StepProps { gate: <T>(fn: (code: string) => Promise<ApiResult<T>>) => Promise<ApiResult<T>>; next: () => void; back: () => void; refresh: () => Promise<void> }
const failText = (r: { error?: string }) => r.error ?? "Something went wrong. Please try again.";

export function SetupWizard() {
  const router = useRouter();
  const [phase, setPhase] = useState<"loading" | "code" | "wizard" | "error">("loading");
  const [state, setState] = useState<SetupState | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [step, setStep] = useState<WizardStep>("license");
  const [lic, setLic] = useState<SetupLicense | null>(null);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [skipped, setSkipped] = useState({ whatsapp: false, email: false });
  const codeRef = useRef("");

  const leave = useCallback(() => router.replace(signInPath()), [router]);

  const refresh = useCallback(async () => {
    const r = await setupApi.state();
    if (r.ok) { setState(r.data); return; }
    if (r.status === 404) { leave(); return; }
    setPhase("error");
  }, [leave]);

  useEffect(() => {
    (async () => {
      const r = await setupApi.state();
      if (r.status === 404) return leave();
      if (!r.ok) return setPhase("error");
      setState(r.data);
      setStep(firstOpenStep(r.data.steps));
      const saved = typeof window !== "undefined" ? sessionStorage.getItem(CODE_KEY) : null;
      if (saved) { codeRef.current = saved; setCode(saved); setPhase("wizard"); } else setPhase("code");
    })();
  }, [leave]);

  /** Wraps every setup call: a wrong or expired code returns to the code screen; 404 means setup is finished. */
  const gate: StepProps["gate"] = useCallback(async (fn) => {
    const r = await fn(codeRef.current);
    if (!r.ok && r.status === 401) {
      sessionStorage.removeItem(CODE_KEY);
      setCodeError("That setup code is not right, or it has expired. Check the code shown by the install and try again.");
      setPhase("code");
    } else if (!r.ok && r.status === 404) leave();
    return r;
  }, [leave]);

  function submitCode(e: React.FormEvent) {
    e.preventDefault();
    const c = code.trim();
    if (!c) { setCodeError("Enter the setup code."); return; }
    codeRef.current = c;
    sessionStorage.setItem(CODE_KEY, c);
    setCodeError(null);
    setPhase("wizard");
  }

  const go = (s: WizardStep) => { if (state && canEnterStep(s, state.steps)) setStep(s); };
  const idx = WIZARD_STEPS.indexOf(step);
  const advance = async () => { await refresh(); setStep(WIZARD_STEPS[Math.min(idx + 1, WIZARD_STEPS.length - 1)]); };
  const props: StepProps = { gate, next: () => { void advance(); }, back: () => setStep(WIZARD_STEPS[Math.max(idx - 1, 0)]), refresh };

  if (phase === "loading") return <Page><Spinner label="Loading setup..." /></Page>;
  if (phase === "error") {
    return (
      <Page>
        <Notice tone="danger" title="Could not load setup.">
          The server did not answer. Check that it is running, then{" "}
          <button className={`underline ${FOCUS}`} onClick={() => location.reload()}>try again</button>.
        </Notice>
      </Page>
    );
  }
  if (phase === "code") {
    return (
      <Page>
        <h1 className="text-2xl font-semibold text-white">Set up SmartCare</h1>
        <Card className="mt-5">
          <form onSubmit={submitCode} className="space-y-4" noValidate>
            <Field id="setup-code" label="Setup code" error={codeError}
              help="This copy shows a one-time code when it first starts: in the install screen, the server log, or the file setup-code.txt. It keeps strangers from setting up your server before you do.">
              <input id="setup-code" className={`${inputCls} font-mono`} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false}
                aria-invalid={Boolean(codeError)} aria-describedby={codeError ? "setup-code-err" : "setup-code-help"} />
            </Field>
            <Button type="submit" className={primary}>Continue</Button>
          </form>
        </Card>
      </Page>
    );
  }

  return (
    <Page>
      <Stepper current={step} state={state} onGo={go} />
      <div className="mt-5">
        {step === "license" && <LicenseStep {...props} done={state?.steps.license === "done"} lic={lic} setLic={setLic} />}
        {step === "domain" && <DomainStep {...props} appPublicUrl={state?.appPublicUrl ?? ""} />}
        {step === "owner" && <OwnerStep {...props} done={state?.steps.owner === "done"} onEmail={setOwnerEmail} />}
        {step === "firm" && <FirmStep {...props} done={state?.steps.firm === "done"} defaultName={lic?.firmLegalName ?? ""} />}
        {step === "integrations" && <IntegrationsStep {...props} ownerEmail={ownerEmail} skipped={skipped} setSkipped={setSkipped} />}
        {step === "health" && <HealthStep {...props} />}
        {step === "complete" && <CompleteStep {...props} state={state} firmName={lic?.firmLegalName ?? ""} skipped={skipped} />}
      </div>
    </Page>
  );
}

/* ------------------------------------------------------------------ stepper */

function Stepper({ current, state, onGo }: { current: WizardStep; state: SetupState | null; onGo: (s: WizardStep) => void }) {
  const i = WIZARD_STEPS.indexOf(current);
  return (
    <nav aria-label="Setup steps">
      <p className="text-sm text-gray-400 sm:hidden">Step {i + 1} of {WIZARD_STEPS.length}: <span className="text-white">{STEP_LABEL[current]}</span></p>
      <ol className="hidden sm:flex sm:flex-wrap gap-x-4 gap-y-2">
        {WIZARD_STEPS.map((s, n) => {
          const doneStep = s !== "complete" && state?.steps[s] === "done";
          const enabled = Boolean(state && canEnterStep(s, state.steps)) && s !== current;
          return (
            <li key={s}>
              <button type="button" disabled={!enabled} onClick={() => onGo(s)} aria-current={s === current ? "step" : undefined}
                className={`flex items-center gap-1.5 rounded text-sm ${FOCUS} ${s === current ? "text-white font-semibold" : enabled ? "text-gray-300 hover:text-white" : "text-gray-500"}`}>
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${doneStep ? "bg-green-700 text-white" : s === current ? "bg-red-600 text-white" : "bg-gray-700"}`}>
                  {doneStep ? <Check className="h-3 w-3" aria-label="done" /> : n + 1}
                </span>
                {STEP_LABEL[s]}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Nav({ back, children }: { back?: () => void; children: React.ReactNode }) {
  return (
    <div className="mt-5 flex flex-wrap gap-3">
      {back && <Button type="button" variant="outline" onClick={back} className={secondary}>Back</Button>}
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ 1 license */

function LicenseStep({ gate, next, done, lic, setLic }: StepProps & { done: boolean; lic: SetupLicense | null; setLic: (l: SetupLicense) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ title: string; body: string } | null>(null);
  const [empty, setEmpty] = useState(false);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) { setEmpty(true); return; }
    setEmpty(false); setErr(null); setBusy(true);
    const r = await gate((c) => setupApi.license(c, text.trim()));
    setBusy(false);
    if (r.ok) { setLic(r.data); return; }
    if (r.code === "LICENSE_INVALID" || r.reason) {
      const c = reasonCopy(r.reason, { appPublicHost: typeof window !== "undefined" ? window.location.host : undefined });
      setErr({ title: c.title, body: c.body });
    } else if (r.status !== 401 && r.status !== 404) setErr({ title: "The key could not be checked.", body: failText(r) });
  }

  return (
    <Card>
      <h1 className="text-xl font-semibold text-white">Welcome. Paste your license key.</h1>
      <p className="mt-1 text-sm text-gray-400">You received this key from SmartCare when you bought the software. It starts with SCL1.</p>
      {lic ? <LicenseSummary lic={lic} /> : done ? (
        <Notice tone="success" className="mt-4">Your key was already checked. You can continue.</Notice>
      ) : (
        <form onSubmit={check} className="mt-4 space-y-3" noValidate>
          <Field id="setup-key" label="License key" error={empty ? "Paste your license key to continue." : null}>
            <textarea id="setup-key" value={text} onChange={(e) => setText(e.target.value)} className={keyBoxCls} spellCheck={false} autoComplete="off" placeholder="SCL1..."
              aria-invalid={empty} aria-describedby={empty ? "setup-key-err" : undefined} />
          </Field>
          {busy && <Spinner label="Checking your key. This works offline." />}
          {err && <Notice tone="danger" title={err.title}>{err.body}</Notice>}
          <Button type="submit" disabled={busy} className={primary}>Check key</Button>
          <p className="text-xs text-gray-400">Nothing is sent to SmartCare. Checking happens on this computer.</p>
        </form>
      )}
      {(lic || done) && <Nav><Button onClick={next} className={primary}>Continue</Button></Nav>}
    </Card>
  );
}

function LicenseSummary({ lic }: { lic: SetupLicense }) {
  const { on } = moduleLists(lic.modules);
  const ended = updatesEnded(lic.updatesUntil);
  return (
    <div className="mt-4 space-y-3">
      <Notice tone="success" title="Key checked. This is what you bought." />
      {ended && <Notice tone="info">{wizardUpdatesNote(lic.updatesUntil)}</Notice>}
      <dl className="divide-y divide-gray-700 rounded-md border border-gray-700 px-3 text-sm">
        <SRow k="Firm">{lic.firmLegalName}</SRow>
        <SRow k="Web address">{lic.domains.join(", ")}</SRow>
        <SRow k={`Features (${on.length})`}>
          <ul className="flex flex-wrap gap-1.5">{on.map((n) => <li key={n} className="rounded bg-green-900/60 px-2 py-0.5 text-xs text-green-100">{n}</li>)}</ul>
        </SRow>
        <SRow k="Limits">
          {Object.entries(lic.limits).map(([k, v]) => `${limitName(k)}: ${v === null ? "no limit" : v}`).join(", ") || "None set"}
        </SRow>
        <SRow k="Updates until">{formatYmd(lic.updatesUntil)}</SRow>
        <SRow k="License number"><span className="font-mono">{lic.lid}</span> (version {lic.seq})</SRow>
      </dl>
    </div>
  );
}
const SRow = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4"><dt className="text-gray-400 sm:w-36 sm:shrink-0">{k}</dt><dd className="min-w-0 break-words text-white">{children}</dd></div>
);

/* ------------------------------------------------------------------ 2 domain */

function DomainStep({ gate, next, back, appPublicUrl }: StepProps & { appPublicUrl: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ title: string; body: string } | null>(null);
  const [ok, setOk] = useState(false);

  async function confirm() {
    setBusy(true); setErr(null);
    const r = await gate((c) => setupApi.domain(c));
    setBusy(false);
    if (r.ok) { setOk(true); return; }
    if (r.code === "LICENSE_INVALID" || r.reason) {
      const host = typeof r.body.appPublicHost === "string" ? r.body.appPublicHost : undefined;
      const domains = Array.isArray(r.body.licensedDomains) ? (r.body.licensedDomains as unknown[]).filter((d): d is string => typeof d === "string") : [];
      const c = reasonCopy(r.reason, { appPublicHost: host, licensedDomains: domains });
      setErr({ title: c.title, body: c.body });
    } else if (r.status !== 401 && r.status !== 404) setErr({ title: "Could not confirm the address.", body: failText(r) });
  }

  return (
    <Card>
      <h1 className="text-xl font-semibold text-white">Confirm your web address</h1>
      <p className="mt-1 text-sm text-gray-400">Your license is made for one web address. This checks that this copy is running at it.</p>
      <p className="mt-4 rounded-md border border-gray-700 bg-gray-900 px-3 py-2 font-mono text-sm break-all text-white">{appPublicUrl || "Not set"}</p>
      {err && <Notice tone="danger" title={err.title} className="mt-3">{err.body}</Notice>}
      {ok && <Notice tone="success" className="mt-3">This address matches your license.</Notice>}
      <Nav back={back}>
        {ok ? <Button onClick={next} className={primary}>Continue</Button>
          : <Button onClick={confirm} disabled={busy} className={primary}>{busy ? "Checking..." : "Confirm this address"}</Button>}
      </Nav>
    </Card>
  );
}

/* ------------------------------------------------------------------ 3 owner */

function OwnerStep({ gate, next, back, done, onEmail }: StepProps & { done: boolean; onEmail: (e: string) => void }) {
  const [f, setF] = useState({ name: "", phone: "", email: "", pw: "", again: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverErr, setServerErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const strength = passwordStrength(f.pw);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.name.trim()) er.name = "Enter your name.";
    if (!f.phone.trim()) er.phone = "Enter your mobile number.";
    if (!f.email.trim() || !/^\S+@\S+\.\S+$/.test(f.email.trim())) er.email = "Enter a valid email address.";
    const pp = passwordProblem(f.pw, f.again);
    if (pp) er.pw = pp;
    setErrors(er); setServerErr(null);
    if (Object.keys(er).length) return;
    setBusy(true);
    const r = await gate((c) => setupApi.owner(c, ownerSetupBody({ name: f.name, email: f.email, phone: f.phone, password: f.pw }, mustChange)));
    setBusy(false);
    if (r.ok) { onEmail(f.email.trim()); setCreated(true); return; }
    if (r.status === 409) setServerErr("An owner login already exists for this copy. Continue to the next step.");
    else if (r.status !== 401 && r.status !== 404) setServerErr(failText(r));
  }

  if (created || done) {
    return (
      <Card>
        <h1 className="text-xl font-semibold text-white">Owner login</h1>
        <Notice tone="success" className="mt-3">{created ? "The owner login is created." : "The owner login already exists."}</Notice>
        <Nav back={back}><Button onClick={next} className={primary}>Continue</Button></Nav>
      </Card>
    );
  }
  return (
    <Card>
      <h1 className="text-xl font-semibold text-white">Create the owner login</h1>
      <p className="mt-1 text-sm text-gray-400">This is the main login for your firm. It adds staff, sets roles and manages settings. It cannot change which features you have.</p>
      <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
        <Field id="o-name" label="Your name" error={errors.name}><input id="o-name" className={inputCls} value={f.name} onChange={set("name")} autoComplete="name" aria-invalid={Boolean(errors.name)} /></Field>
        <Field id="o-phone" label="Mobile number" help="Used to sign in." error={errors.phone}><input id="o-phone" type="tel" className={inputCls} value={f.phone} onChange={set("phone")} autoComplete="tel" aria-invalid={Boolean(errors.phone)} /></Field>
        <Field id="o-email" label="Email" error={errors.email}><input id="o-email" type="email" className={inputCls} value={f.email} onChange={set("email")} autoComplete="email" aria-invalid={Boolean(errors.email)} /></Field>
        <Field id="o-pw" label="Password" help={`At least ${MIN_PASSWORD} characters. Mix letters and numbers.`} error={errors.pw}>
          <input id="o-pw" type="password" className={inputCls} value={f.pw} onChange={set("pw")} autoComplete="new-password" aria-invalid={Boolean(errors.pw)} />
          {f.pw && <p className={`text-xs ${strength === "good" ? "text-green-400" : strength === "ok" ? "text-amber-300" : "text-red-300"}`} aria-live="polite">
            {strength === "good" ? "Good password." : strength === "ok" ? "Getting there." : "Too short."}</p>}
        </Field>
        <Field id="o-again" label="Type it again"><input id="o-again" type="password" className={inputCls} value={f.again} onChange={set("again")} autoComplete="new-password" /></Field>
        <div className="space-y-1.5">
          <label htmlFor="o-must" className="flex items-center gap-2 text-sm text-gray-200">
            <input id="o-must" type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} aria-describedby="o-must-help" className="h-4 w-4 shrink-0" /> Ask the owner to choose a new password at first sign-in
          </label>
          <p id="o-must-help" className="text-xs text-gray-400">Tick this when you are setting up this copy for someone else. They sign in with the password above, then must choose their own.</p>
        </div>
        <Notice tone="info" title="If you forget this password">
          Call SmartCare. After they check it is you, they give you a code that works for 48 hours on your address only. Write this down and keep it safe.
        </Notice>
        {serverErr && <Notice tone="danger">{serverErr}</Notice>}
        <Nav back={back}><Button type="submit" disabled={busy} className={primary}>{busy ? "Creating..." : "Create login"}</Button></Nav>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------------ 4 firm */

function FirmStep({ gate, next, back, done, defaultName }: StepProps & { done: boolean; defaultName: string }) {
  const [f, setF] = useState({ name: defaultName, address: "", phone: "", email: "", website: "" });
  const [logo, setLogo] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverErr, setServerErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.name.trim()) er.name = "Enter your firm name.";
    if (!f.address.trim()) er.address = "Enter your address.";
    if (!f.phone.trim()) er.phone = "Enter a phone number for customers.";
    if (!f.email.trim() || !/^\S+@\S+\.\S+$/.test(f.email.trim())) er.email = "Enter a valid email address.";
    if (logo && logo.size > MAX_LOGO_BYTES) er.logo = LOGO_TOO_BIG;
    setErrors(er); setServerErr(null);
    if (Object.keys(er).length) return;
    const form = new FormData();
    form.set("name", f.name.trim()); form.set("address", f.address.trim()); form.set("phone", f.phone.trim()); form.set("email", f.email.trim());
    if (f.website.trim()) form.set("website", f.website.trim());
    if (logo) form.set("logo", logo);
    setBusy(true);
    const r = await gate((c) => setupApi.firm(c, form));
    setBusy(false);
    if (r.ok) setSaved(true);
    else if (r.status !== 401 && r.status !== 404) setServerErr(failText(r));
  }

  if (saved || done) {
    return (
      <Card>
        <h1 className="text-xl font-semibold text-white">About your firm</h1>
        <Notice tone="success" className="mt-3">{saved ? "Your firm details are saved." : "Your firm details are already saved."}</Notice>
        <Nav back={back}><Button onClick={next} className={primary}>Continue</Button></Nav>
      </Card>
    );
  }
  return (
    <Card>
      <h1 className="text-xl font-semibold text-white">About your firm</h1>
      <p className="mt-1 text-sm text-gray-400">This shows on your screens, printed papers and WhatsApp messages.</p>
      <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
        <Field id="f-name" label="Firm name" help="Filled in from your license. You can shorten it." error={errors.name}><input id="f-name" className={inputCls} value={f.name} onChange={set("name")} autoComplete="organization" aria-invalid={Boolean(errors.name)} /></Field>
        <Field id="f-address" label="Address" error={errors.address}><input id="f-address" className={inputCls} value={f.address} onChange={set("address")} autoComplete="street-address" aria-invalid={Boolean(errors.address)} /></Field>
        <Field id="f-phone" label="Phone for customers" error={errors.phone}><input id="f-phone" type="tel" className={inputCls} value={f.phone} onChange={set("phone")} autoComplete="tel" aria-invalid={Boolean(errors.phone)} /></Field>
        <Field id="f-email" label="Email" error={errors.email}><input id="f-email" type="email" className={inputCls} value={f.email} onChange={set("email")} aria-invalid={Boolean(errors.email)} /></Field>
        <Field id="f-web" label="Website (optional)"><input id="f-web" type="url" className={inputCls} value={f.website} onChange={set("website")} /></Field>
        <Field id="f-logo" label="Logo (optional)" help="PNG or JPG, square, at least 256 px. Under 2 MB." error={errors.logo}>
          <input id="f-logo" type="file" accept="image/png,image/jpeg" onChange={(e) => setLogo(e.target.files?.[0] ?? null)}
            className={`block w-full text-sm text-gray-300 file:mr-3 file:rounded-md file:border-0 file:bg-gray-700 file:px-3 file:py-2 file:text-white ${FOCUS}`} aria-invalid={Boolean(errors.logo)} />
        </Field>
        {serverErr && <Notice tone="danger">{serverErr}</Notice>}
        <Nav back={back}><Button type="submit" disabled={busy} className={primary}>{busy ? "Saving..." : "Continue"}</Button></Nav>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------------ 5 integrations */

type TestState = { s: "idle" } | { s: "testing" } | { s: "done"; ok: boolean; detail: string };

function TestResult({ t, failLead }: { t: TestState; failLead: string }) {
  if (t.s === "testing") return <Spinner label="Testing..." />;
  if (t.s !== "done") return null;
  return t.ok ? <Notice tone="success" title="Connected">{t.detail}</Notice> : <Notice tone="danger" title={failLead}>{t.detail}</Notice>;
}

function IntegrationsStep({ gate, next, back, ownerEmail, skipped, setSkipped }: StepProps & { ownerEmail: string; skipped: { whatsapp: boolean; email: boolean }; setSkipped: (s: { whatsapp: boolean; email: boolean }) => void }) {
  const [storage, setStorage] = useState<TestState>({ s: "idle" });
  const [wa, setWa] = useState({ phoneNumberId: "", accessToken: "", businessAccountId: "", appSecret: "", verifyToken: "" });
  const [waState, setWaState] = useState<"open" | "saved" | "skipped">("open");
  const [waTest, setWaTest] = useState<TestState>({ s: "idle" });
  const [waTo, setWaTo] = useState("");
  const [waErr, setWaErr] = useState<string | null>(null);
  const [em, setEm] = useState({ host: "", port: "587", secure: false, user: "", password: "", from: "" });
  // The box follows the port (465 -> on) until the user clicks it.
  const [emSecureTouched, setEmSecureTouched] = useState(false);
  const emSecure = emSecureTouched ? em.secure : effectiveSecure(null, null, Number(em.port));
  const [emState, setEmState] = useState<"open" | "saved" | "skipped">("open");
  const [emTest, setEmTest] = useState<TestState>({ s: "idle" });
  const [emTo, setEmTo] = useState(ownerEmail);
  const [emErr, setEmErr] = useState<string | null>(null);

  async function testStorage() {
    setStorage({ s: "testing" });
    const r = await gate((c) => setupApi.test(c, "storage"));
    setStorage(r.ok ? { s: "done", ok: r.data.ok, detail: r.data.detail } : { s: "done", ok: false, detail: "Could not reach it. Check the address and keys." });
  }

  async function saveWa(e: React.FormEvent) {
    e.preventDefault();
    if (Object.values(wa).some((v) => !v.trim())) { setWaErr("Fill in all five WhatsApp fields, or skip WhatsApp for now."); return; }
    setWaErr(null); setWaTest({ s: "testing" });
    const s = await gate((c) => setupApi.whatsapp(c, { ...wa }));
    if (!s.ok) { setWaTest({ s: "idle" }); if (s.status !== 401 && s.status !== 404) setWaErr(failText(s)); return; }
    setWaState("saved");
    const t = await gate((c) => setupApi.test(c, "whatsapp", waTo.trim() || undefined));
    setWaTest(t.ok ? { s: "done", ok: t.data.ok, detail: t.data.detail } : { s: "done", ok: false, detail: failText(t) });
  }
  async function skipWa() {
    const r = await gate((c) => setupApi.whatsapp(c, { skip: true }));
    if (r.ok) { setWaState("skipped"); setSkipped({ ...skipped, whatsapp: true }); } else if (r.status !== 401 && r.status !== 404) setWaErr(failText(r));
  }

  async function saveEmail(e: React.FormEvent) {
    e.preventDefault();
    const port = Number(em.port);
    if (!em.host.trim() || !em.user.trim() || !em.password || !em.from.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
      setEmErr("Fill in the server, a port number, user, password and sender address, or skip email for now."); return;
    }
    setEmErr(null); setEmTest({ s: "testing" });
    const s = await gate((c) => setupApi.email(c, { host: em.host.trim(), port, secure: emSecure, user: em.user.trim(), password: em.password, from: em.from.trim() }));
    if (!s.ok) { setEmTest({ s: "idle" }); if (s.status !== 401 && s.status !== 404) setEmErr(failText(s)); return; }
    setEmState("saved");
    const t = await gate((c) => setupApi.test(c, "email", emTo.trim() || undefined));
    setEmTest(t.ok ? { s: "done", ok: t.data.ok, detail: t.data.detail } : { s: "done", ok: false, detail: failText(t) });
  }
  async function skipEmail() {
    const r = await gate((c) => setupApi.email(c, { skip: true }));
    if (r.ok) { setEmState("skipped"); setSkipped({ ...skipped, email: true }); } else if (r.status !== 401 && r.status !== 404) setEmErr(failText(r));
  }

  const ready = waState !== "open" && emState !== "open";
  return (
    <div className="space-y-5">
      <Card>
        <h1 className="text-xl font-semibold text-white">Connect your services</h1>
        <p className="mt-1 text-sm text-gray-400">You can finish these later from Settings. Only connect what you have now.</p>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-white">File storage</h2>
        <p className="mt-1 text-sm text-gray-400">Set when the server is installed. This only checks that it works.</p>
        <div className="mt-3 space-y-3">
          <TestResult t={storage} failLead="Could not reach it." />
          <Button type="button" variant="outline" onClick={testStorage} disabled={storage.s === "testing"} className={secondary}>Test connection</Button>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold text-white">WhatsApp Business</h2><span className="rounded bg-gray-700 px-2 py-0.5 text-xs">Optional now</span></div>
        {waState === "skipped" ? (
          <Notice tone="warning" title="If you skip WhatsApp" className="mt-3">
            Automatic messages will not be sent and WhatsApp Notifications will show &quot;Setup needed&quot;. You can still sign in with your password. Sign-in by WhatsApp code and &quot;forgot password&quot; by code will not work until you connect it.
          </Notice>
        ) : waState === "saved" ? (
          <div className="mt-3"><TestResult t={waTest} failLead="WhatsApp did not accept these details." /></div>
        ) : (
          <form onSubmit={saveWa} className="mt-3 space-y-3" noValidate>
            <Field id="wa-pid" label="Phone number ID" help="A long number from your Meta dashboard. It is not your phone number."><input id="wa-pid" className={inputCls} value={wa.phoneNumberId} onChange={(e) => setWa({ ...wa, phoneNumberId: e.target.value })} autoComplete="off" /></Field>
            <Field id="wa-tok" label="Access token" help="Stays on your server. Never shown again."><input id="wa-tok" type="password" className={inputCls} value={wa.accessToken} onChange={(e) => setWa({ ...wa, accessToken: e.target.value })} autoComplete="off" /></Field>
            <Field id="wa-waba" label="Business account ID"><input id="wa-waba" className={inputCls} value={wa.businessAccountId} onChange={(e) => setWa({ ...wa, businessAccountId: e.target.value })} autoComplete="off" /></Field>
            <Field id="wa-sec" label="App secret"><input id="wa-sec" type="password" className={inputCls} value={wa.appSecret} onChange={(e) => setWa({ ...wa, appSecret: e.target.value })} autoComplete="off" /></Field>
            <Field id="wa-ver" label="Webhook verify token"><input id="wa-ver" className={inputCls} value={wa.verifyToken} onChange={(e) => setWa({ ...wa, verifyToken: e.target.value })} autoComplete="off" /></Field>
            <Field id="wa-to" label="Send a test message to (optional)" help="A mobile number with country code."><input id="wa-to" type="tel" className={inputCls} value={waTo} onChange={(e) => setWaTo(e.target.value)} /></Field>
            <TestResult t={waTest} failLead="WhatsApp did not accept these details." />
            {waErr && <Notice tone="danger">{waErr}</Notice>}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={waTest.s === "testing"} className={primary}>Save and test connection</Button>
              <Button type="button" variant="outline" onClick={skipWa} className={secondary}>Skip WhatsApp for now</Button>
            </div>
          </form>
        )}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold text-white">Email (SMTP)</h2><span className="rounded bg-gray-700 px-2 py-0.5 text-xs">Optional now</span></div>
        {emState === "skipped" ? (
          <Notice tone="warning" title="If you skip email" className="mt-3">Email codes and messages will show &quot;Setup needed&quot; until you connect it from Settings.</Notice>
        ) : emState === "saved" ? (
          <div className="mt-3"><TestResult t={emTest} failLead="The email server did not accept these details." /></div>
        ) : (
          <form onSubmit={saveEmail} className="mt-3 space-y-3" noValidate>
            <Field id="em-host" label="Mail server"><input id="em-host" className={inputCls} value={em.host} onChange={(e) => setEm({ ...em, host: e.target.value })} autoComplete="off" /></Field>
            <Field id="em-port" label="Port"><input id="em-port" inputMode="numeric" className={inputCls} value={em.port} onChange={(e) => setEm({ ...em, port: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm text-gray-200"><input type="checkbox" checked={emSecure} onChange={(e) => { setEmSecureTouched(true); setEm({ ...em, secure: e.target.checked }); }} className="h-4 w-4 shrink-0" /> Use a secure connection (SSL/TLS)</label>
            <Field id="em-user" label="User name"><input id="em-user" className={inputCls} value={em.user} onChange={(e) => setEm({ ...em, user: e.target.value })} autoComplete="off" /></Field>
            <Field id="em-pw" label="Password" help="Stays on your server. Never shown again."><input id="em-pw" type="password" className={inputCls} value={em.password} onChange={(e) => setEm({ ...em, password: e.target.value })} autoComplete="off" /></Field>
            <Field id="em-from" label="Send from"><input id="em-from" className={inputCls} value={em.from} onChange={(e) => setEm({ ...em, from: e.target.value })} autoComplete="off" /></Field>
            <Field id="em-to" label="Send a test email to (optional)"><input id="em-to" type="email" className={inputCls} value={emTo} onChange={(e) => setEmTo(e.target.value)} /></Field>
            <TestResult t={emTest} failLead="The email server did not accept these details." />
            {emErr && <Notice tone="danger">{emErr}</Notice>}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={emTest.s === "testing"} className={primary}>Save and test connection</Button>
              <Button type="button" variant="outline" onClick={skipEmail} className={secondary}>Skip email for now</Button>
            </div>
          </form>
        )}
      </Card>

      <Nav back={back}>
        <Button onClick={next} disabled={!ready} className={primary}>Continue</Button>
        {!ready && <p className="self-center text-xs text-gray-400">Connect or skip WhatsApp and email to continue.</p>}
      </Nav>
    </div>
  );
}

/* ------------------------------------------------------------------ 6 health */

function HealthStep({ gate, next, back }: StepProps) {
  const [checks, setChecks] = useState<HealthCheck[] | null>(null);
  const [err, setErr] = useState(false);
  const fetchChecks = useCallback(async () => {
    const r = await gate((c) => setupApi.health(c));
    if (r.ok) setChecks(r.data.checks ?? []); else if (r.status !== 401 && r.status !== 404) setErr(true);
  }, [gate]);
  const run = () => { setChecks(null); setErr(false); void fetchChecks(); };
  useEffect(() => {
    let live = true;
    void gate((c) => setupApi.health(c)).then((r) => {
      if (!live) return;
      if (r.ok) setChecks(r.data.checks ?? []); else if (r.status !== 401 && r.status !== 404) setErr(true);
    });
    return () => { live = false; };
  }, [gate]);
  const failed = checks?.filter((c) => !c.ok) ?? [];
  return (
    <Card>
      <h1 className="text-xl font-semibold text-white">Health check</h1>
      <p className="mt-1 text-sm text-gray-400">A last look that the database, storage, license and clock are fine.</p>
      <div className="mt-4">
        {!checks && !err && <Spinner label="Checking..." />}
        {err && <Notice tone="danger" title="Could not run the health check.">Try again.</Notice>}
        {checks && (
          <ul className="divide-y divide-gray-700 rounded-md border border-gray-700">
            {checks.map((c) => (
              <li key={c.name} className="flex items-start gap-3 px-3 py-2 text-sm">
                <span className={c.ok ? "text-green-400" : "text-red-400"} aria-hidden>{c.ok ? "OK" : "Fix"}</span>
                <span className="min-w-0"><span className="font-medium text-white">{c.name}</span> <span className="text-gray-400 break-words">{c.detail}</span><span className="sr-only">{c.ok ? " passed" : " needs attention"}</span></span>
              </li>
            ))}
          </ul>
        )}
        {failed.length > 0 && <Notice tone="warning" className="mt-3">Some checks need attention. You can still finish setup and fix these later, but they may stop parts of SmartCare from working.</Notice>}
      </div>
      <Nav back={back}>
        <Button type="button" variant="outline" onClick={run} className={secondary}>Run again</Button>
        <Button onClick={next} disabled={!checks} className={primary}>Continue</Button>
      </Nav>
    </Card>
  );
}

/* ------------------------------------------------------------------ 7 complete */

function CompleteStep({ gate, back, state, firmName, skipped }: StepProps & { state: SetupState | null; firmName: string; skipped: { whatsapp: boolean; email: boolean } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [redirect, setRedirect] = useState<string | null>(null);
  const ok = canComplete(state?.steps);

  async function finish() {
    setBusy(true); setErr(null);
    const r = await gate((c) => setupApi.complete(c));
    setBusy(false);
    if (r.ok) { sessionStorage.removeItem(CODE_KEY); setRedirect(signInPath(r.data.redirect)); }
    else if (r.status === 409) setErr("Setup is not finished yet. Go back and complete the license, owner login and firm steps.");
    else if (r.status !== 401 && r.status !== 404) setErr(failText(r));
  }

  if (redirect) {
    return (
      <Card className="text-center sm:p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-900" aria-hidden><Check className="h-7 w-7 text-green-300" /></div>
        <h1 className="mt-3 text-2xl font-semibold text-white">{firmName ? `${firmName} is ready` : "Your SmartCare is ready"}</h1>
        <p className="mt-2 text-gray-300">Sign in with the number you just set up.</p>
        <div className="mx-auto mt-5 max-w-sm text-left">
          <p className="text-sm font-medium text-white">Still to do</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-gray-300">{stillToDo(skipped).map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
        <Button onClick={() => router.replace(redirect)} className={`mt-6 ${primary}`}>Open SmartCare</Button>
      </Card>
    );
  }
  return (
    <Card>
      <h1 className="text-xl font-semibold text-white">Finish setup</h1>
      <p className="mt-1 text-sm text-gray-400">After this, the setup screens close for good. Lost owner access is fixed with a recovery code from your provider.</p>
      {!ok && <Notice tone="warning" className="mt-3">The license, owner login and firm steps must be done first. Go back and finish them.</Notice>}
      {err && <Notice tone="danger" className="mt-3">{err}</Notice>}
      <Nav back={back}><Button onClick={finish} disabled={busy || !ok} className={primary}>{busy ? "Finishing..." : "Finish setup"}</Button></Nav>
    </Card>
  );
}
