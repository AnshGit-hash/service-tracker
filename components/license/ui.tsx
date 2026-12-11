"use client";

// components/license/ui.tsx: small shared pieces for the license screens (dark theme, single column, 360px and up).

import type React from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { contactLine, hasContact, isPlainEmail, isPlainPhone, NO_CONTACT_TEXT, UNVERIFIED_CONTACT_NOTE, type ProviderInfo } from "./messages";

export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500";

export function Page({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className="min-h-screen bg-gray-900 text-gray-100 px-4 py-8 sm:py-12">
      <div className={cn("mx-auto w-full", wide ? "max-w-3xl" : "max-w-[680px]")}>{children}</div>
    </main>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn("rounded-lg border border-gray-700 bg-gray-800 p-4 sm:p-6", className)}>{children}</section>;
}

type Tone = "danger" | "success" | "info" | "warning";
const TONES: Record<Tone, string> = {
  danger: "border-red-700 bg-red-950/50 text-red-100",
  success: "border-green-700 bg-green-950/40 text-green-100",
  info: "border-sky-700 bg-sky-950/40 text-sky-100",
  warning: "border-amber-700 bg-amber-950/40 text-amber-100",
};
const ICONS: Record<Tone, React.ReactNode> = {
  danger: <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />,
  success: <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />,
  info: <Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />,
  warning: <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />,
};

/** Errors use role=alert so screen readers announce them; the rest use role=status. */
export function Notice({ tone, title, children, className }: { tone: Tone; title?: string; children?: React.ReactNode; className?: string }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex gap-2 rounded-md border p-3 text-sm", TONES[tone], className)}>
      {ICONS[tone]}
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "mt-1" : ""}>{children}</div>}
      </div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-gray-300">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label}
    </p>
  );
}

export function Field({ id, label, help, error, children }: { id: string; label: string; help?: string; error?: string | null; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-gray-200">{label}</label>
      {children}
      {help && !error && <p id={`${id}-help`} className="text-xs text-gray-400">{help}</p>}
      {error && <p id={`${id}-err`} role="alert" className="text-xs text-red-300">{error}</p>}
    </div>
  );
}

export const inputCls = cn(
  "w-full rounded-md border border-gray-600 bg-gray-900 px-3 py-2 text-sm text-white placeholder:text-gray-500 min-h-[44px]",
  FOCUS,
);
export const keyBoxCls = cn(inputCls, "font-mono text-xs min-h-[9rem] resize-y break-all");

/** Provider contact block. Shows only what the license carries; otherwise a neutral line. Never invents anything. */
export function ContactBlock({ provider, className }: { provider: ProviderInfo; className?: string }) {
  if (!hasContact(provider)) {
    return <p className={cn("text-sm text-gray-400", className)}>{provider.name ? `${provider.name}. ` : ""}{NO_CONTACT_TEXT}</p>;
  }
  // Plain text by default. Only a well-formed email or phone becomes a mailto:/tel: link; no other link is ever built from it.
  const email = provider.email && isPlainEmail(provider.email) ? <a className={cn("text-red-400 underline", FOCUS)} href={`mailto:${provider.email}`}>{provider.email}</a> : provider.email;
  const phone = provider.phone && isPlainPhone(provider.phone) ? <a className={cn("text-red-400 underline", FOCUS)} href={`tel:${provider.phone.replace(/\s+/g, "")}`}>{provider.phone}</a> : provider.phone;
  return (
    <div className={className}>
      <p className="text-sm text-gray-300" aria-label={contactLine(provider)}>
        {provider.name ? `${provider.name}: ` : "Contact: "}
        {email}
        {provider.email && provider.phone ? ", " : null}
        {phone}
      </p>
      {provider.verified === false && <p className="mt-1 text-xs text-gray-400">{UNVERIFIED_CONTACT_NOTE}</p>}
    </div>
  );
}
