"use client";
import { AlertTriangle } from "lucide-react";
import { SIGNING_KEY_BODY, SIGNING_KEY_TITLE } from "./logic";

/** Shown when the server answered 503 SIGNING_KEY_MISSING. No retry button: it cannot be fixed from this screen. */
export function SigningKeyNotice() {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-md border border-yellow-700 bg-yellow-950/40 p-3 text-sm text-yellow-100">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div><p className="font-medium">{SIGNING_KEY_TITLE}</p><p>{SIGNING_KEY_BODY}</p></div>
    </div>
  );
}
