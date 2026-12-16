"use client";
// Recovery token (Q10): signed, 48 hours, single use, one of the license's domains. Shown once, with a copy button.

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ErrorBlock, Notice } from "../shared";
import { CARD, INPUT, MUTED, OUTLINE_BTN, PRIMARY_BTN } from "../styles";
import { useLoad } from "../use-load";
import { isSigningKeyMissing, licenseAdminApi } from "./api";
import { KeyBox } from "./key-box";
import { issueErrorText, recoveryValidText } from "./logic";
import { SigningKeyNotice } from "./signing-notice";

export function Recovery({ initialLid, signingMissing, onSigningMissing }: { initialLid: string | null; signingMissing: boolean; onSigningMissing: () => void }) {
  const { toast } = useToast();
  const list = useLoad(() => licenseAdminApi.list(), "recovery-list");
  const [lid, setLid] = useState(initialLid ?? "");
  const [seenLid, setSeenLid] = useState(initialLid);
  if (seenLid !== initialLid) { setSeenLid(initialLid); if (initialLid) setLid(initialLid); }
  const [domain, setDomain] = useState("");
  const [how, setHow] = useState("");
  const [password, setPassword] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ token: string; expiresAt: string; lid: string } | null>(null);

  const active = (list.data ?? []).filter((l) => l.status === "active");
  const chosen = active.find((l) => l.lid === lid);
  const howOk = how.trim().length >= 3;

  async function create() {
    if (!chosen) return;
    setBusy(true); setProblem(null);
    try {
      const r = await licenseAdminApi.recoveryToken(chosen.lid, { verifiedHow: how.trim(), password, ...(domain ? { domain } : {}) });
      setIssued({ ...r, lid: chosen.lid });
      setChecked(false); setHow("");
      toast({ title: "Recovery token created", description: "It was written to the audit log." });
    } catch (e) {
      if (isSigningKeyMissing(e)) onSigningMissing(); else setProblem(issueErrorText(e));
    } finally { setBusy(false); setPassword(""); } // the password never stays in the form, whatever the answer
  }

  return (
    <div className="space-y-4">
      <Notice>The token works once, only on that firm&apos;s domain, and stops working after 48 hours.</Notice>
      {list.error ? <ErrorBlock message="Could not load the licenses. Try again." onRetry={list.reload} /> : (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="rc-lid" className="text-white">License</Label>
            <select id="rc-lid" value={lid} onChange={(e) => { setLid(e.target.value); setDomain(""); setIssued(null); }} className={`h-10 w-full rounded-md border px-3 text-sm sm:max-w-md ${INPUT}`}>
              <option value="">{list.loading ? "Loading..." : "Choose a license"}</option>
              {active.map((l) => <option key={l.lid} value={l.lid}>{l.lid}: {l.firmLegalName}</option>)}
            </select>
          </div>
          {chosen && chosen.domains.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="rc-domain" className="text-white">Domain the token will work on</Label>
              <select id="rc-domain" value={domain} onChange={(e) => setDomain(e.target.value)} className={`h-10 w-full rounded-md border px-3 text-sm sm:max-w-md ${INPUT}`}>
                <option value="">{chosen.domains[0]} (first)</option>
                {chosen.domains.slice(1).map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="rc-how" className="text-white">How did you check it is really the owner?</Label>
            <Input id="rc-how" value={how} onChange={(e) => setHow(e.target.value)} className={INPUT} maxLength={500} autoComplete="off" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rc-pw" className="text-white">Your password</Label>
            <Input id="rc-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${INPUT} sm:max-w-md`} autoComplete="current-password" required aria-required="true" />
            <p className={`text-xs ${MUTED}`}>Your own sign-in password, checked again before a token is made. It is not stored.</p>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox id="rc-ok" checked={checked} onCheckedChange={(c) => setChecked(c === true)} className="mt-0.5 border-gray-400" />
            <label htmlFor="rc-ok" className="text-sm text-white">I have checked that I am speaking to the firm&apos;s owner.</label>
          </div>
          {signingMissing && <SigningKeyNotice />}
          {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
          <Button className={PRIMARY_BTN} onClick={create} disabled={busy || !chosen || !checked || !howOk || !password || signingMissing}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}Create recovery token
          </Button>
        </div>
      )}
      {issued && (
        <Card className={CARD}><CardContent className="space-y-3 pt-6">
          <KeyBox id="rc-token" label={`Recovery token for ${issued.lid}`} text={issued.token} copyLabel="Copy token" />
          <p className="text-sm text-white">{recoveryValidText(issued.expiresAt)}</p>
          <p className={`text-xs ${MUTED}`}>Shown once: it is not stored, so copy it now. Give it to the owner by phone. Logged in the audit log.</p>
          <Button variant="outline" className={OUTLINE_BTN} onClick={() => setIssued(null)}>Done, hide the token</Button>
        </CardContent></Card>
      )}
    </div>
  );
}
