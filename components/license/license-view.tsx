"use client";

// components/license/license-view.tsx: /license. Read-only. Modules, limits with usage, domain, updates-until, key id and version.
// Owner only: paste-new-key form. No prices, plan names or edit controls (US-014).

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { useEntitlements } from "@/components/entitlements/entitlements-provider";
import { licenseApi, type ApiResult, type LicenseView } from "./api";
import {
  formatYmd, limitName, limitPercent, limitText, moduleLists, problemCopy, readProvider, updatesNote, type ProviderInfo,
} from "./messages";
import { LicenseNotices } from "@/components/owner/license-notices";
import { OwnerSignIn } from "./owner-sign-in";
import { PasteKeyForm } from "./paste-key-form";
import { Card, ContactBlock, FOCUS, Notice, Page } from "./ui";

type Load = { s: "loading" } | { s: "signin" } | { s: "error"; message: string } | { s: "ok"; v: LicenseView };

function toLoad(r: ApiResult<LicenseView>): Load {
  if (r.ok) return { s: "ok", v: r.data };
  if (r.status === 401) return { s: "signin" };
  if (r.status === 403) return { s: "error", message: "Only the owner and firm admins can see the license." };
  return { s: "error", message: "Could not load your license. Try again." };
}

export function LicenseViewPage() {
  const { user, loading: authLoading } = useAuth();
  const { provider: entProvider } = useEntitlements();
  const [load, setLoad] = useState<Load>({ s: "loading" });

  const fetchIt = useCallback(async () => {
    setLoad(toLoad(await licenseApi.get()));
  }, []);

  useEffect(() => {
    let live = true;
    void licenseApi.get().then((r) => { if (live) setLoad(toLoad(r)); });
    return () => { live = false; };
  }, []);
  const retry = () => { setLoad({ s: "loading" }); void fetchIt(); };

  const isOwner = (user?.role as string | undefined) === "owner";
  const fromLicense = load.s === "ok" ? readProvider(load.v) : readProvider(null);
  const provider: ProviderInfo = {
    name: fromLicense.name ?? entProvider?.name ?? null,
    email: fromLicense.email ?? entProvider?.email ?? null,
    phone: fromLicense.phone ?? entProvider?.phone ?? null,
  };

  return (
    <Page wide>
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-white">License</h1>
        <p className="mt-1 text-sm text-gray-400">Your features are set by your license. You can see them here but not change them.</p>
      </header>

      {load.s === "loading" && (
        <div aria-busy="true" aria-label="Loading your license" className="space-y-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-gray-800" />)}
        </div>
      )}

      {load.s === "signin" && !authLoading && (
        <Card className="max-w-md">
          <h2 className="mb-1 text-lg font-semibold text-white">Sign in to see your license</h2>
          <p className="mb-4 text-sm text-gray-400">Use the owner login or a firm admin login.</p>
          <OwnerSignIn onSignedIn={fetchIt} />
        </Card>
      )}

      {load.s === "error" && (
        <Notice tone="danger" title={load.message}>
          <Button variant="outline" onClick={retry} className="mt-2 border-gray-500 bg-transparent text-white hover:bg-gray-700">Try again</Button>
        </Notice>
      )}

      {load.s === "ok" && <LicenseBody v={load.v} provider={provider} isOwner={isOwner} onApplied={(v) => setLoad({ s: "ok", v })} />}

      <p className="mt-8 text-sm"><Link href="/dashboard" className={`text-red-400 underline ${FOCUS}`}>Back to dashboard</Link></p>
    </Page>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
      <dt className="text-sm text-gray-400 sm:w-44 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-white">{children}</dd>
    </div>
  );
}

export function LicenseBody({ v, provider, isOwner, onApplied }: { v: LicenseView; provider: ProviderInfo; isOwner: boolean; onApplied: (v: LicenseView) => void }) {
  const note = updatesNote(v.updatesUntil, v.updatesActive);
  const { on, off } = moduleLists(v.modules);
  const problem = v.problem ? problemCopy(v.problem.code) : null;

  return (
    <div className="space-y-5">
      <LicenseNotices view={v} inline role={isOwner ? "owner" : "firmAdmin"} />
      {v.problem?.code === "SUPERSEDED" ? (
        <Notice tone="info" title="A newer license key exists for this install.">Paste it below. Nothing is locked and no date applies.</Notice>
      ) : problem && (
        <Notice tone="danger" title="There is a problem with your license.">
          {problem.summary} {problem.code ? `Code ${problem.code}.` : ""} Paste a new key below, or contact your provider.
        </Notice>
      )}
      {note && <Notice tone="info" title="Updates and support ended">{note}</Notice>}

      <Card>
        <h2 className="text-lg font-semibold text-white">Details</h2>
        <dl className="mt-2 divide-y divide-gray-700">
          <Row label="Issued to">{v.firmLegalName}</Row>
          <Row label="Web address">{v.domains?.length ? v.domains.join(", ") : "Not set"}</Row>
          <Row label="License number"><span className="font-mono">{v.lid}</span> (version {v.seq})</Row>
          <Row label="Issued on">{formatYmd(v.issuedAt) || v.issuedAt}</Row>
          <Row label="Updates until">{formatYmd(v.updatesUntil) || v.updatesUntil}{note ? " (ended, the software still works)" : ""}</Row>
          <Row label="Software version">{`Version ${v.version ?? v.appVersion} · Feature line ${v.featureLine ?? "unknown"}`}</Row>
          <Row label="Branding">{v.whiteLabel ? "White-label: your name only" : "Shows 'Powered by SmartCare'"}</Row>
        </dl>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-white">Limits and usage</h2>
        {v.limits?.length ? (
          <ul className="mt-3 space-y-4">
            {v.limits.map((l) => {
              const pct = limitPercent(l);
              return (
                <li key={l.resource}>
                  <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between">
                    <span id={`lim-${l.resource}`} className="text-sm text-gray-200">{limitName(l.resource)}</span>
                    <span className="text-sm text-gray-400">{limitText(l)}</span>
                  </div>
                  {pct !== null && <Progress value={pct} aria-labelledby={`lim-${l.resource}`} className="mt-1 h-2 bg-gray-700" />}
                </li>
              );
            })}
          </ul>
        ) : <p className="mt-2 text-sm text-gray-400">No limits are set.</p>}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-white">Features</h2>
        {on.length === 0 && off.length === 0 && <p className="mt-2 text-sm text-gray-400">No features are listed.</p>}
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {on.map((n) => (
            <li key={n} className="flex items-center gap-2 text-sm text-white"><Check className="h-4 w-4 text-green-400" aria-hidden /> {n} <span className="sr-only">included</span></li>
          ))}
          {off.map((n) => (
            <li key={n} className="flex items-center gap-2 text-sm text-gray-500"><X className="h-4 w-4" aria-hidden /> {n} <span className="sr-only">not in your license</span></li>
          ))}
        </ul>
        {off.length > 0 && <p className="mt-3 text-xs text-gray-400">Features marked with a cross are not in your license. Contact your provider to add them.</p>}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-white">Add features or raise a limit</h2>
        <p className="mt-1 mb-3 text-sm text-gray-400">To add features or raise a limit, ask your provider for a new key and paste it here.</p>
        {isOwner ? <PasteKeyForm provider={provider} onApplied={onApplied} /> : <p className="text-sm text-gray-400">Only the owner can paste a new key.</p>}
        <ContactBlock provider={provider} className="mt-4" />
      </Card>
    </div>
  );
}
