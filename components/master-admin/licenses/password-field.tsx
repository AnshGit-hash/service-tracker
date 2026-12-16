"use client";
// "Your password" for the issuer actions that sign something (issue, re-issue, recovery token): the master admin's own password,
// checked again by the server, never stored. The caller clears it after every answer.

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INPUT, MUTED } from "../styles";

export function PasswordField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-white">Your password</Label>
      <Input id={id} type="password" value={value} onChange={(e) => onChange(e.target.value)} className={`${INPUT} sm:max-w-md`} autoComplete="current-password" required aria-required="true" />
      <p className={`text-xs ${MUTED}`}>Your own sign-in password, checked again before the key is made. It is not stored.</p>
    </div>
  );
}
