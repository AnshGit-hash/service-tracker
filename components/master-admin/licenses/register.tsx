"use client";
// Issued licenses: the register table, the version history of one license, download, revoke (confirmed).

import { useState } from "react";
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { downloadText } from "../api";
import { formatDay } from "../logic";
import { EmptyBlock, ErrorBlock, LoadingBlock, Notice } from "../shared";
import { DIALOG, MUTED, OUTLINE_BTN, PRIMARY_BTN } from "../styles";
import { useLoad } from "../use-load";
import { downloadName, licenseAdminApi } from "./api";
import { issueErrorText, modulesCount, statusLabel, versionState } from "./logic";
import type { LicenseListItem } from "./types";

export function Register({ refreshKey, onReissue, onRecovery, onChanged }: {
  refreshKey: number; onReissue: (lid: string) => void; onRecovery: (lid: string) => void; onChanged: () => void;
}) {
  const { data, loading, error, reload } = useLoad(() => licenseAdminApi.list(), `list-${refreshKey}`);
  const [openLid, setOpenLid] = useState<string | null>(null);

  if (loading && !data) return <LoadingBlock />;
  if (error) return <ErrorBlock message="Could not load the issued licenses. Try again." onRetry={reload} />;
  const items = data ?? [];
  return (
    <div className="space-y-3">
      {items.length === 0 ? <EmptyBlock>No licenses issued yet. Create the first one in New license.</EmptyBlock> : (
        <div className="overflow-x-auto rounded-md border border-gray-700">
          <Table>
            <TableHeader>
              <TableRow className="border-gray-700 hover:bg-gray-700/50">
                {["License", "Firm", "Domain", "Updates until", "Status", "Actions"].map((h) => <TableHead key={h} className="text-white">{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((l) => (
                <TableRow key={l.lid} className="border-gray-700 hover:bg-gray-700/50">
                  <TableCell className="text-gray-200"><div className="font-mono">{l.lid}</div><div className={`text-xs ${MUTED}`}>v{l.currentSeq}, {formatDay(l.issuedAt)}</div></TableCell>
                  <TableCell className="text-gray-200">{l.firmLegalName}</TableCell>
                  <TableCell className="max-w-[14rem] break-words text-gray-300">{l.domains.join(", ")}</TableCell>
                  <TableCell className="text-gray-300">{formatDay(l.updatesUntil)}</TableCell>
                  <TableCell><Badge className={l.status === "revoked" ? "bg-red-700 text-white" : "bg-green-700 text-white"}>{statusLabel(l.status, l.currentSeq)}</Badge></TableCell>
                  <TableCell><Button size="sm" variant="outline" className={OUTLINE_BTN} onClick={() => setOpenLid(l.lid)} aria-label={`Open ${l.lid}`}>Open</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className={`text-xs ${MUTED}`}>Revoking only reaches copies that check in. A copy that never connects keeps working.</p>
      <Detail lid={openLid} item={items.find((i) => i.lid === openLid)} onClose={() => setOpenLid(null)}
        onReissue={(l) => { setOpenLid(null); onReissue(l); }} onRecovery={(l) => { setOpenLid(null); onRecovery(l); }} onChanged={() => { reload(); onChanged(); }} />
    </div>
  );
}

function Detail({ lid, item, onClose, onReissue, onRecovery, onChanged }: {
  lid: string | null; item?: LicenseListItem; onClose: () => void; onReissue: (l: string) => void; onRecovery: (l: string) => void; onChanged: () => void;
}) {
  const { toast } = useToast();
  const { data, loading, error, reload } = useLoad(() => (lid ? licenseAdminApi.get(lid) : Promise.resolve(null)), `detail-${lid}`);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function dl(seq: number) {
    if (!lid) return;
    try { downloadText(downloadName(lid, seq), await licenseAdminApi.download(lid, seq), "text/plain;charset=utf-8"); }
    catch (e) { setProblem(issueErrorText(e)); }
  }
  async function revoke() {
    if (!lid) return;
    setBusy(true); setProblem(null);
    try {
      await licenseAdminApi.revoke(lid);
      toast({ title: "License revoked", description: `${lid} was written to the audit log.` });
      setConfirm(false); reload(); onChanged();
    } catch (e) { setProblem(issueErrorText(e)); } finally { setBusy(false); }
  }

  const revoked = data?.status === "revoked";
  const versions = data ? [...data.versions].sort((a, b) => b.seq - a.seq) : [];
  return (
    <>
      <Dialog open={!!lid} onOpenChange={(o) => { if (!o) { setConfirm(false); setProblem(null); onClose(); } }}>
        <DialogContent className={`${DIALOG} max-h-[90vh] overflow-y-auto sm:max-w-2xl`}>
          <DialogHeader>
            <DialogTitle>{item?.lid ?? lid}{item ? `: ${item.firmLegalName}` : ""}</DialogTitle>
            <DialogDescription className="text-gray-300">Version history. A key cannot be edited: changes are new versions.</DialogDescription>
          </DialogHeader>
          {loading && !data && <LoadingBlock rows={3} />}
          {error && <ErrorBlock message="Could not load this license. Try again." onRetry={reload} />}
          {data && (
            <div className="space-y-4">
              {revoked && <Notice tone="warning" title="This license is revoked.">Only copies that check in will notice. It cannot be re-issued.</Notice>}
              <p className="text-sm text-gray-300">Domains: {data.domains.join(", ")}. Hosting: {data.hosting === "self" ? "firm's own server" : "hosted by us"}.{data.directoryCode ? ` Company code ${data.directoryCode}.` : ""}</p>
              <ul className="divide-y divide-gray-700 rounded-md border border-gray-700">
                {versions.map((v) => (
                  <li key={v.seq} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-sm">
                    <span className="font-semibold text-white">v{v.seq}</span>
                    <span className="text-gray-300">{formatDay(v.issuedAt)}</span>
                    <Badge className={v.state === "current" && !revoked ? "bg-green-700 text-white" : "bg-gray-600 text-white"}>{versionState(v.state, versions.find((x) => x.seq === v.seq + 1)?.seq, revoked)}</Badge>
                    <span className="text-gray-300">{modulesCount(v.payload.modules)} modules{v.payload.whiteLabel ? ", white-label" : ""}</span>
                    <span className="text-gray-400">Updates until {formatDay(v.payload.updatesUntil)}</span>
                    {v.note && <span className="w-full text-xs text-gray-400">Note: {v.note}</span>}
                    <Button size="sm" variant="outline" className={`${OUTLINE_BTN} ml-auto`} onClick={() => dl(v.seq)} aria-label={`Download version ${v.seq}`}><Download className="mr-1 h-3 w-3" aria-hidden />Download</Button>
                  </li>
                ))}
              </ul>
              {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
              <DialogFooter className="gap-2 sm:gap-2">
                <Button className={PRIMARY_BTN} disabled={revoked} onClick={() => lid && onReissue(lid)}>Re-issue</Button>
                <Button variant="outline" className={OUTLINE_BTN} disabled={revoked} onClick={() => lid && onRecovery(lid)}>Recovery token</Button>
                <Button variant="outline" className="border-red-700 bg-transparent text-red-300 hover:bg-red-950" disabled={revoked} onClick={() => setConfirm(true)}>Revoke</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={confirm} onOpenChange={(o) => !o && !busy && setConfirm(false)}>
        <DialogContent className={DIALOG}>
          <DialogHeader>
            <DialogTitle>Revoke {lid}?</DialogTitle>
            <DialogDescription className="text-gray-300">Copies that check in online will start the warning, then lock out. Copies that never connect keep working. You cannot re-issue or give a recovery token for a revoked license.</DialogDescription>
          </DialogHeader>
          {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" className={OUTLINE_BTN} onClick={() => setConfirm(false)} disabled={busy}>Cancel</Button>
            <Button className="bg-red-700 text-white hover:bg-red-800" onClick={revoke} disabled={busy}>{busy ? "Revoking..." : "Revoke license"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
