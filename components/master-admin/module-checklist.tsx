"use client";
// 20 switches in 6 groups, with one-line descriptions, "Needs:" lines, override markers (DESIGN 3, 5.1, 5.2).

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { MODULES } from "@/lib/modules";
import { MODULE_GROUPS, moduleName, needsLine, requirementText } from "./logic";
import { SWITCH } from "./styles";
import type { ModuleFlagMap, ModuleKey } from "./types";

interface Props {
  modules: ModuleFlagMap;
  onToggle?: (key: ModuleKey, on: boolean) => void;
  /** Template values; rows that differ get "Differs from plan". */
  base?: ModuleFlagMap;
  readOnly?: boolean;
}

export function ModuleChecklist({ modules, onToggle, base, readOnly }: Props) {
  const [showTable, setShowTable] = useState(false);
  return (
    <div className="space-y-4">
      {MODULE_GROUPS.map((g) => {
        const on = g.modules.filter((k) => modules[k]).length;
        return (
          <section key={g.id} aria-labelledby={`grp-${g.id}`} className="rounded-md border border-gray-700 bg-gray-800">
            <header className="flex items-center justify-between border-b border-gray-700 px-4 py-2">
              <h3 id={`grp-${g.id}`} className="text-sm font-semibold text-white">{g.name}</h3>
              <span className="text-xs text-gray-400">{on} of {g.modules.length} on</span>
            </header>
            <ul>
              {g.modules.map((k) => {
                const differs = base !== undefined && base[k] !== modules[k];
                const needs = needsLine(k);
                return (
                  <li key={k} className={`flex items-start gap-3 px-4 py-3 border-b border-gray-700/60 last:border-b-0 ${differs ? "border-l-4 border-l-yellow-500" : ""}`}>
                    <Switch
                      id={`mod-${k}`}
                      checked={modules[k]}
                      disabled={readOnly || !onToggle}
                      onCheckedChange={(v) => onToggle?.(k, v)}
                      className={SWITCH}
                      aria-describedby={`mod-${k}-d`}
                    />
                    <label htmlFor={`mod-${k}`} className="min-w-0 flex-1 cursor-pointer">
                      <span className="block text-sm font-medium text-white">{MODULES[k].name}</span>
                      <span id={`mod-${k}-d`} className="block text-xs text-gray-400">{MODULES[k].description}</span>
                      {needs && <span className="block text-xs text-gray-500">{needs}</span>}
                    </label>
                    {differs && <Badge className="bg-yellow-700 text-white shrink-0">Differs from plan: {base![k] ? "on" : "off"}</Badge>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <div>
        <button type="button" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable} className="flex items-center gap-1 text-sm text-gray-300 hover:text-white">
          {showTable ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Which module needs which?
        </button>
        {showTable && (
          <table className="mt-2 w-full text-sm">
            <thead><tr className="text-left text-gray-400"><th className="py-1 pr-4 font-normal">Module</th><th className="py-1 font-normal">Needs</th></tr></thead>
            <tbody>
              {MODULE_GROUPS.flatMap((g) => g.modules).map((k) => (
                <tr key={k} className="border-t border-gray-700"><td className="py-1 pr-4 text-white">{moduleName(k)}</td><td className="py-1 text-gray-300">{MODULES[k].requires.length ? MODULES[k].requires.map(requirementText).join(", ") : "Nothing"}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
