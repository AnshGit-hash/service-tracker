"use client";

// components/brand-warranty/register-panel.tsx
// Every serial registered under a brand: search, sale date, and blocking one that must not get warranty.

import { useCallback, useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ProductView, SerialPage, SerialView } from "@/lib/services/brandWarranty.service";
import { Field, INPUT, OUTLINE, PRIMARY, Problem, SELECT, StatusBadge, api, count, dayLabel } from "./shared";

function SerialDialog({ row, onClose, onSaved }: { row: SerialView; onClose: () => void; onSaved: () => void }) {
    const [saleDate, setSaleDate] = useState(row.saleDate ?? "");
    const [blocked, setBlocked] = useState(row.blocked);
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const result = await api(`/serials/${row.id}`, "PATCH", { saleDate: saleDate || null, blocked, note });
        setBusy(false);
        if (result.ok) onSaved();
        else setError(result.message);
    };
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="bg-gray-800 border-gray-700 text-white">
                <DialogHeader>
                    <DialogTitle className="font-mono">{row.serial}</DialogTitle>
                    <DialogDescription className="text-gray-400">{row.productName} ({row.modelNo}), made on {dayLabel(row.manufacturedOn)}</DialogDescription>
                </DialogHeader>
                <form onSubmit={save} className="space-y-4">
                    <Field id="bw-serial-sale" label="Sale date" hint="Leave it empty when it is not known.">
                        <Input id="bw-serial-sale" type="date" min={row.manufacturedOn} value={saleDate} onChange={(e) => setSaleDate(e.target.value)} className={`${INPUT} [color-scheme:dark]`} />
                    </Field>
                    <label className="flex items-center gap-2 text-sm text-gray-300">
                        <input type="checkbox" checked={blocked} onChange={(e) => setBlocked(e.target.checked)} className="h-4 w-4 accent-red-600" />
                        Blocked: this unit gets no warranty (stolen, scrapped, returned)
                    </label>
                    <Field id="bw-serial-note" label={blocked && !row.blocked ? "Reason" : "Reason (optional)"} hint="Kept with your name. Customers never see it.">
                        <Input id="bw-serial-note" maxLength={300} required={blocked && !row.blocked} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} />
                    </Field>
                    {error && <Problem>{error}</Problem>}
                    <div className="flex gap-2">
                        <Button type="submit" disabled={busy} className={PRIMARY}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
                        <Button type="button" variant="outline" className={OUTLINE} onClick={onClose}>Cancel</Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}

export function RegisterPanel({ brandId, products }: { brandId: string; products: ProductView[] }) {
    const [typed, setTyped] = useState("");
    const [query, setQuery] = useState({ q: "", productId: "", page: 1 });
    const [data, setData] = useState<SerialPage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<SerialView | null>(null);

    const load = useCallback(async () => {
        const params = new URLSearchParams({ brandId, page: String(query.page), ...(query.q ? { q: query.q } : {}), ...(query.productId ? { productId: query.productId } : {}) });
        const result = await api<SerialPage>(`/serials?${params}`);
        if (!result.ok) return setError(result.message);
        setError(null);
        setData(result.data);
    }, [brandId, query]);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load when shown and when the search changes
    useEffect(() => { void load(); }, [load]);

    const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardContent className="space-y-4 pt-6">
                <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setQuery({ ...query, q: typed.trim(), page: 1 }); }}>
                    <div className="min-w-56 flex-1"><Field id="bw-reg-search" label="Serial number starts with"><Input id="bw-reg-search" value={typed} onChange={(e) => setTyped(e.target.value)} className={`${INPUT} font-mono`} /></Field></div>
                    <div className="min-w-56"><Field id="bw-reg-product" label="Product">
                        <select id="bw-reg-product" value={query.productId} onChange={(e) => setQuery({ ...query, productId: e.target.value, page: 1 })} className={SELECT}>
                            <option value="">All products</option>
                            {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.modelNo})</option>)}
                        </select>
                    </Field></div>
                    <Button type="submit" className={PRIMARY}><Search className="mr-1 h-4 w-4" />Search</Button>
                </form>
                {error && <Problem>{error}</Problem>}
                {data && <p className="text-sm text-gray-400">{count(data.total, "serial number")}</p>}
                {data && data.items.length > 0 && (
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader><TableRow className="border-gray-700">{["Serial number", "Product", "Made on", "Sold on", "Warranty", "Until", ""].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
                            <TableBody>
                                {data.items.map((row) => (
                                    <TableRow key={row.id} className="border-gray-700 text-gray-200">
                                        <TableCell className="font-mono text-white">{row.serial}</TableCell>
                                        <TableCell>{row.productName}<div className="text-xs text-gray-400">{row.modelNo}</div></TableCell>
                                        <TableCell className="whitespace-nowrap">{dayLabel(row.manufacturedOn)}</TableCell>
                                        <TableCell className="whitespace-nowrap">{dayLabel(row.saleDate)}</TableCell>
                                        <TableCell><StatusBadge status={row.warranty.status} /></TableCell>
                                        <TableCell className="whitespace-nowrap">{row.blocked ? "-" : dayLabel(row.warranty.extraThrough ?? row.warranty.coveredThrough)}</TableCell>
                                        <TableCell className="text-right"><Button size="sm" variant="outline" className={OUTLINE} onClick={() => setOpen(row)}>Change</Button></TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
                {pages > 1 && (
                    <div className="flex items-center gap-3 text-sm text-gray-300">
                        <Button size="sm" variant="outline" className={OUTLINE} disabled={query.page <= 1} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Previous</Button>
                        Page {query.page} of {pages.toLocaleString("en-IN")}
                        <Button size="sm" variant="outline" className={OUTLINE} disabled={query.page >= pages} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Next</Button>
                    </div>
                )}
                {open && <SerialDialog row={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
            </CardContent>
        </Card>
    );
}
