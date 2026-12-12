"use client";
// Read-only box with Copy and Download for a license key or a recovery token. The text is never logged or stored by the page.

import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { downloadText } from "../api";
import { MUTED, OUTLINE_BTN } from "../styles";

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export function KeyBox({ id, label, text, copyLabel, download, help }: {
  id: string; label: string; text: string; copyLabel: string; download?: { filename: string; label: string }; help?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    setState((await copyText(text)) ? "copied" : "failed");
    setTimeout(() => setState("idle"), 2500);
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-white">{label}</Label>
      <textarea id={id} readOnly value={text} rows={6} onFocus={(e) => e.currentTarget.select()} spellCheck={false}
        className="w-full break-all rounded-md border border-gray-600 bg-gray-900 p-3 font-mono text-xs text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500" />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className={OUTLINE_BTN} onClick={copy}>
          {state === "copied" ? <Check className="mr-2 h-4 w-4" aria-hidden /> : <Copy className="mr-2 h-4 w-4" aria-hidden />}{copyLabel}
        </Button>
        {download && (
          <Button type="button" variant="outline" className={OUTLINE_BTN} onClick={() => downloadText(download.filename, text, "text/plain;charset=utf-8")}>
            <Download className="mr-2 h-4 w-4" aria-hidden />{download.label}
          </Button>
        )}
        <span role="status" className="text-xs text-gray-300">{state === "copied" ? "Copied." : state === "failed" ? "Could not copy. Select the text and copy it by hand." : ""}</span>
      </div>
      {help && <p className={`text-xs ${MUTED}`}>{help}</p>}
    </div>
  );
}
