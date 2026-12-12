"use client";

// components/license/recover-view.tsx: /recover. Redeems the 48-hour recovery token (Q10, P2.10.7).
// POST /api/license/recover { token, newPassword, newEmail?, newPhone? }. The token resets the owner password and nothing else.

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { licenseApi, SIGN_IN_PATH } from "./api";
import { passwordProblem, recoveryCopy, MIN_PASSWORD } from "./messages";
import { Card, Field, FOCUS, inputCls, keyBoxCls, Notice, Page } from "./ui";

export function RecoverView() {
  const [token, setToken] = useState("");
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [errors, setErrors] = useState<{ token?: string; pw?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: { token?: string; pw?: string } = {};
    if (!token.trim()) errs.token = "Paste your recovery code.";
    const pp = passwordProblem(pw, again);
    if (pp) errs.pw = pp;
    setErrors(errs);
    setServerError(null);
    if (errs.token || errs.pw) return;
    setBusy(true);
    const r = await licenseApi.recover({
      token: token.trim(), newPassword: pw,
      ...(email.trim() ? { newEmail: email.trim() } : {}),
      ...(phone.trim() ? { newPhone: phone.trim() } : {}),
    });
    setBusy(false);
    if (r.ok) setDone(true);
    else if (r.code === "RECOVERY_INVALID") setServerError(recoveryCopy(r.reason));
    else if (r.status === 429) setServerError("Too many tries. Wait a few minutes and try again.");
    else setServerError(r.error ?? recoveryCopy(undefined));
  }

  if (done) {
    return (
      <Page>
        <Card className="text-center sm:p-8">
          <h1 className="text-2xl font-semibold text-white">Password changed</h1>
          <p className="mt-3 text-gray-300">Sign in with your new password. The recovery code cannot be used again.</p>
          <Button asChild className="mt-5 bg-red-600 hover:bg-red-700 text-white min-h-[44px]"><Link href={SIGN_IN_PATH}>Go to sign in</Link></Button>
        </Card>
      </Page>
    );
  }

  return (
    <Page>
      <h1 className="text-2xl font-semibold text-white">Recover the owner login</h1>
      <p className="mt-2 mb-5 text-sm text-gray-400">
        Your provider gave you a recovery code after checking it is you. It works for 48 hours, once, on this web address only.
        It resets the owner password and nothing else.
      </p>
      <Card>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field id="rec-token" label="Recovery code" error={errors.token ?? null}>
            <textarea id="rec-token" value={token} onChange={(e) => setToken(e.target.value)} className={keyBoxCls} spellCheck={false} autoComplete="off"
              aria-invalid={Boolean(errors.token)} aria-describedby={errors.token ? "rec-token-err" : undefined} />
          </Field>
          <Field id="rec-pw" label="New password" help={`At least ${MIN_PASSWORD} characters. Mix letters and numbers.`} error={errors.pw ?? null}>
            <input id="rec-pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} className={inputCls} autoComplete="new-password"
              aria-invalid={Boolean(errors.pw)} aria-describedby={errors.pw ? "rec-pw-err" : "rec-pw-help"} />
          </Field>
          <Field id="rec-again" label="Type it again">
            <input id="rec-again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} className={inputCls} autoComplete="new-password" />
          </Field>
          <Field id="rec-email" label="New email (optional)" help="Only fill this in if the owner email has changed.">
            <input id="rec-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoComplete="email" />
          </Field>
          <Field id="rec-phone" label="New mobile number (optional)" help="Only fill this in if the owner number has changed.">
            <input id="rec-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} autoComplete="tel" />
          </Field>
          {serverError && <Notice tone="danger">{serverError}</Notice>}
          <Button type="submit" disabled={busy} className="bg-red-600 hover:bg-red-700 text-white min-h-[44px]">{busy ? "Checking..." : "Reset password"}</Button>
        </form>
      </Card>
      <p className="mt-6 text-sm"><Link href={SIGN_IN_PATH} className={`text-red-400 underline ${FOCUS}`}>Back to sign in</Link></p>
    </Page>
  );
}
