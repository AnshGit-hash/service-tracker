"use client";
// "Exactly what the key unlocks": firm, domains, modules (green badges), what is not included, limits, dates.

import { Badge } from "@/components/ui/badge";
import { MODULE_KEYS } from "@/lib/modules";
import { formatDay, moduleName } from "../logic";
import { CARD, MUTED } from "../styles";
import type { Summary } from "./types";

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4"><dt className={`text-sm sm:w-44 sm:shrink-0 ${MUTED}`}>{k}</dt><dd className="min-w-0 break-words text-sm text-white">{children}</dd></div>
);

export function SummaryCard({ s }: { s: Summary }) {
  const on = new Set(s.modules.map((m) => m.key));
  const off = MODULE_KEYS.filter((k) => !on.has(k));
  return (
    <section className={`rounded-lg border p-4 ${CARD}`} aria-label="License summary">
      <dl className="divide-y divide-gray-700">
        <Row k="Firm">{s.firmLegalName}</Row>
        <Row k="Hosting">{s.hosting === "self" ? "On the firm's own server" : "Hosted by us"}</Row>
        <Row k="Domains">{s.domains.join(", ")}</Row>
        <Row k="Updates until">{formatDay(s.updatesUntil)}</Row>
        <Row k="White-label">{s.whiteLabel ? "Yes: hides 'Powered by SmartCare'" : "No"}</Row>
        <Row k="Revocation check">{s.revocationCheck ? "On: the copy checks in about once a month" : "Off"}</Row>
        <Row k="Warning period">{s.warnDays} days before a license problem locks the copy</Row>
        {s.directoryCode && <Row k="Company code"><span className="font-mono">{s.directoryCode}</span></Row>}
        <Row k={`Modules it will unlock (${s.modules.length})`}>
          <ul className="flex flex-wrap gap-1.5">{s.modules.map((m) => <li key={m.key}><Badge className="bg-green-800 text-white">{m.name}</Badge></li>)}</ul>
          {s.modules.length === 0 && <span className={MUTED}>None</span>}
        </Row>
        <Row k="Not included">{off.length ? off.map(moduleName).join(", ") : "Nothing: every module is included"}</Row>
        <Row k="Limits">
          <ul className="space-y-0.5">{s.limits.map((l) => <li key={l.resource}>{l.label}: {l.limit === null ? "Unlimited" : l.limit}</li>)}</ul>
        </Row>
      </dl>
    </section>
  );
}
