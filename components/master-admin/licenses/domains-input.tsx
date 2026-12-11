"use client";
// Domain names as removable chips: type, press Enter or "Add domain".

import { useState } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INPUT, MUTED, OUTLINE_BTN } from "../styles";
import { domainProblem, normalizeDomain } from "./logic";

export function DomainsInput({ id, domains, onChange, error, help }: { id: string; domains: string[]; onChange: (d: string[]) => void; error?: string | null; help?: string }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  function add() {
    if (!text.trim()) return;
    const p = domainProblem(text, domains);
    setProblem(p);
    if (p) return;
    onChange([...domains, normalizeDomain(text)]);
    setText("");
  }
  const msg = problem ?? error ?? null;
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-white">Domain names</Label>
      <div className="flex gap-2">
        <Input id={id} value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} placeholder="service.firm.com" className={INPUT}
          aria-invalid={Boolean(msg)} aria-describedby={`${id}-msg`} autoComplete="off"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <Button type="button" variant="outline" className={OUTLINE_BTN} onClick={add}>Add domain</Button>
      </div>
      <ul className="flex flex-wrap gap-2" aria-label="Domains">
        {domains.map((d) => (
          <li key={d}><Badge className="gap-1 bg-gray-700 text-white">{d}
            <button type="button" aria-label={`Remove ${d}`} onClick={() => onChange(domains.filter((x) => x !== d))} className="rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500"><X className="h-3 w-3" aria-hidden /></button>
          </Badge></li>
        ))}
      </ul>
      <p id={`${id}-msg`} role={msg ? "alert" : undefined} className={`text-xs ${msg ? "text-red-400" : MUTED}`}>
        {msg ?? help ?? ""}
      </p>
    </div>
  );
}
