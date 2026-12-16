"use client";
// Six limit rows: whole number or Unlimited, 0 allowed (DESIGN 5.1, 5.2). With `usage` it becomes the firm view.

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { LIMIT_KEYS, LIMITS } from "@/lib/modules";
import { formatLimitValue, parseLimitInput, usageLevel, usagePercent } from "./logic";
import { INPUT } from "./styles";
import type { LimitKey, LimitMap, UsageRow } from "./types";

interface Props {
  limits: LimitMap;
  onChange?: (key: LimitKey, value: number | null) => void;
  /** Template values: shows "Plan: 50 GB" and a differs marker. */
  base?: LimitMap;
  usage?: UsageRow[];
  readOnly?: boolean;
}

function LimitRow({ k, value, onChange, base, used, readOnly }: { k: LimitKey; value: number | null; onChange?: (v: number | null) => void; base?: number | null; used?: number; readOnly?: boolean }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const [invalid, setInvalid] = useState(false);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(value === null ? "" : String(value)); setInvalid(false); }
  const def = LIMITS[k];
  const differs = base !== undefined && base !== value;
  const level = used !== undefined ? usageLevel(used, value) : "ok";
  const pct = used !== undefined ? usagePercent(used, value) : null;
  const over = used !== undefined && value !== null && used > value;
  return (
    <div className={`grid gap-3 px-4 py-3 border-b border-gray-700/60 last:border-b-0 md:grid-cols-[1.4fr_1.2fr_1fr_1.4fr] md:items-center ${differs ? "border-l-4 border-l-yellow-500" : ""}`}>
      <div>
        <label htmlFor={`lim-${k}`} className="text-sm font-medium text-white">{def.label}</label>
        {k === "monthlyServiceRequests" && <p className="text-xs text-gray-400">Resets on the 1st of each month</p>}
        {differs && <Badge className="mt-1 bg-yellow-700 text-white">Differs from plan</Badge>}
      </div>
      <div className="flex items-center gap-3">
        <Input
          id={`lim-${k}`} inputMode="numeric" disabled={readOnly || value === null} value={text} aria-invalid={invalid}
          placeholder={value === null ? "Unlimited" : "0"} className={`w-24 ${INPUT} ${invalid ? "border-red-500" : ""}`}
          onChange={(e) => {
            setText(e.target.value);
            const p = parseLimitInput(e.target.value);
            if (p === undefined || p === null) setInvalid(true);
            else { setInvalid(false); onChange?.(p); }
          }}
          onBlur={() => { if (invalid) { setText(value === null ? "" : String(value)); setInvalid(false); } }}
        />
        <label className="flex items-center gap-2 text-sm text-gray-300">
          <Checkbox checked={value === null} disabled={readOnly} onCheckedChange={(c) => onChange?.(c ? null : 0)} aria-label={`${def.label}: unlimited`} className="border-gray-500" />Unlimited
        </label>
        {invalid && <span role="alert" className="text-xs text-red-400">Whole number, 0 or more</span>}
      </div>
      <div className="text-sm text-gray-400">{base !== undefined ? `Plan: ${formatLimitValue(k, base)}` : " "}</div>
      <div className="text-sm">
        {used !== undefined ? (
          <div>
            <div className="flex items-center gap-2 text-gray-300">
              <span>{used} of {value === null ? "Unlimited" : value}</span>
              {over && <Badge className="bg-red-700 text-white">Over limit</Badge>}
            </div>
            {pct !== null && (
              <div className="mt-1 h-2 w-full rounded bg-gray-700" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${def.label} used`}>
                <div className={`h-2 rounded ${level === "full" ? "bg-red-600" : level === "warn" ? "bg-yellow-500" : "bg-green-600"}`} style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        ) : <span className="text-gray-500">0 means none allowed</span>}
      </div>
    </div>
  );
}

export function LimitsEditor({ limits, onChange, base, usage, readOnly }: Props) {
  return (
    <div className="rounded-md border border-gray-700 bg-gray-800">
      <div className="hidden md:grid grid-cols-[1.4fr_1.2fr_1fr_1.4fr] gap-3 border-b border-gray-700 px-4 py-2 text-xs text-gray-400">
        <span>Limit</span><span>This {usage ? "firm" : "plan"}</span><span>{base ? "Plan value" : ""}</span><span>{usage ? "Used now" : "Help"}</span>
      </div>
      {LIMIT_KEYS.map((k) => (
        <LimitRow key={k} k={k} value={limits[k]} base={base?.[k]} used={usage?.find((u) => u.resource === k)?.used} readOnly={readOnly} onChange={onChange && ((v) => onChange(k, v))} />
      ))}
    </div>
  );
}
