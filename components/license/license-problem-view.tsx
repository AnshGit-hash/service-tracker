"use client";

// components/license/license-problem-view.tsx: /license-problem. Full page, no business screens.
// Reason in plain words + code, provider contact only from the license, owner sign-in and paste form. Data is never touched.

import { useCallback, useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { getInstance, licenseApi, type LicenseView } from "./api";
import { problemCopy, readProvider, type ProviderInfo, NO_PROVIDER } from "./messages";
import { OwnerSignIn } from "./owner-sign-in";
import { PasteKeyForm } from "./paste-key-form";
import { Card, ContactBlock, Page, Spinner } from "./ui";

interface Info { reason?: string; licensedFor: string[]; runningAt: string; provider: ProviderInfo }

export function LicenseProblemView() {
  const { user, loading: authLoading } = useAuth();
  const [info, setInfo] = useState<Info | null>(null);
  const [applied, setApplied] = useState(false);

  const load = useCallback(async (): Promise<Info> => {
    const [inst, lic] = await Promise.all([getInstance(), licenseApi.get()]);
    let reason: string | undefined;
    let licensedFor: string[] = [];
    // Before sign-in the contact comes from /api/instance (with `providerVerified`); a signed-in owner's license view overrides it.
    let provider = inst.ok ? readProvider(inst.data) : NO_PROVIDER;
    if (lic.ok) {
      const v: LicenseView = lic.data;
      reason = typeof v.problem?.code === "string" ? v.problem.code : undefined;
      licensedFor = v.domains ?? [];
      const fromLicense = readProvider(v);
      if (fromLicense.email || fromLicense.phone || fromLicense.name) provider = { ...fromLicense, verified: provider.verified ?? fromLicense.verified };
    } else {
      // 503 LICENSE_INVALID carries `reason` for owner/admin only (P2.3.8); anyone else gets no reason.
      reason = lic.reason;
    }
    const runningAt = typeof window !== "undefined" ? window.location.host : inst.ok ? inst.data.publicUrl : "";
    return { reason, licensedFor, runningAt, provider };
  }, []);

  useEffect(() => {
    let live = true;
    void load().then((i) => { if (live) setInfo(i); });
    return () => { live = false; };
  }, [load]);

  const isOwner = (user?.role as string | undefined) === "owner";
  const copy = problemCopy(info?.reason);

  return (
    <Page>
      <Card className="text-center sm:p-8">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-gray-900" aria-hidden>
          <KeyRound className="h-8 w-8 text-red-500" />
        </div>
        <h1 className="text-2xl font-semibold text-white">License problem</h1>
        {!info ? (
          <div className="mt-4 flex justify-center"><Spinner label="Checking the license..." /></div>
        ) : (
          <>
            <p className="mt-3 text-gray-300">{copy.summary} Your data is safe and has not been touched.</p>
            <dl className="mx-auto mt-5 max-w-sm space-y-2 text-left text-sm">
              <div className="flex justify-between gap-4"><dt className="text-gray-400">Reason code</dt><dd className="font-mono text-white">{copy.code || "Shown to the owner after sign-in"}</dd></div>
              {info.licensedFor.length > 0 && (
                <div className="flex justify-between gap-4"><dt className="text-gray-400">License is for</dt><dd className="break-all text-right text-white">{info.licensedFor.join(", ")}</dd></div>
              )}
              {info.runningAt && (
                <div className="flex justify-between gap-4"><dt className="text-gray-400">Running at</dt><dd className="break-all text-right text-white">{info.runningAt}</dd></div>
              )}
            </dl>
            <ContactBlock provider={info.provider} className="mt-5" />
          </>
        )}
      </Card>

      {info && !authLoading && (
        <Card className="mt-5">
          <h2 className="text-lg font-semibold text-white">Owner: fix the license</h2>
          {applied ? (
            <p role="status" className="mt-2 text-sm text-green-300">
              Key accepted. <a className="underline" href="/dashboard">Open SmartCare</a>.
            </p>
          ) : isOwner ? (
            <div className="mt-3">
              <p className="mb-3 text-sm text-gray-400">Paste the new key you were sent. Only this page and the License page are open until the problem is fixed.</p>
              <PasteKeyForm provider={info.provider} onApplied={() => setApplied(true)} />
            </div>
          ) : (
            <div className="mt-3">
              <p className="mb-3 text-sm text-gray-400">Sign in with the owner login to paste a new key.</p>
              <OwnerSignIn onSignedIn={() => { void load().then(setInfo); }} />
            </div>
          )}
        </Card>
      )}
    </Page>
  );
}
