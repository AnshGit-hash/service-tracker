"use client";

// components/brand-warranty/entries-panel.tsx
// The entries made so far, newest first, each with its list to download; and the unknown serials customers checked.

import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BatchView, MissView } from "@/lib/services/brandWarranty.service";
import { saveSheet } from "./files";
import { ConfirmButton, OUTLINE, Problem, api, count, dayLabel, monthsLabel } from "./shared";

/** Saves an entry's serials as Excel. Answers with what went wrong, or null. */
export async function downloadBatch(batch: BatchView): Promise<string | null> {
    const result = await api<{ serials: string[] }>(`/batches/${batch.id}`);
    if (!result.ok) return result.message;
    const rows = result.data.serials.map((serial) => [serial, batch.productName, batch.modelNo, batch.manufacturedOn, monthsLabel(batch.warrantyMonths)]);
    await saveSheet(`serials-${batch.firstSerial.replace(/[^A-Za-z0-9-]+/g, "_")}.xlsx`, [["Serial number", "Product", "Model", "Manufacturing date", "Warranty"], ...rows]);
    return null;
}

export function EntriesPanel({ brandId, isAdmin, onChanged }: { brandId: string; isAdmin: boolean; onChanged: () => void }) {
    const [batches, setBatches] = useState<BatchView[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const result = await api<{ batches: BatchView[] }>(`/batches?brandId=${brandId}`);
        if (result.ok) setBatches(result.data.batches);
        else setError(result.message);
    }, [brandId]);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load when shown
    useEffect(() => { void load(); }, [load]);

    const remove = async (batch: BatchView) => {
        setError(null);
        const result = await api(`/batches/${batch.id}`, "DELETE");
        if (!result.ok) return setError(result.message);
        await load();
        onChanged();
    };

    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardContent className="space-y-4 pt-6">
                <h3 className="font-semibold text-white">Entries</h3>
                {error && <Problem>{error}</Problem>}
                {batches?.length === 0 && <p className="text-sm text-gray-400">Nothing entered yet.</p>}
                {batches && batches.length > 0 && (
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader><TableRow className="border-gray-700">{["Entered", "Product", "Serial numbers", "Made on", "Warranty", ""].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
                            <TableBody>
                                {batches.map((batch) => (
                                    <TableRow key={batch.id} className="border-gray-700 text-gray-200">
                                        <TableCell className="whitespace-nowrap">{dayLabel(batch.createdAt)}<div className="text-xs text-gray-400">{batch.createdByName}</div></TableCell>
                                        <TableCell className="text-white">{batch.productName}<div className="text-xs text-gray-400">{batch.modelNo}{batch.reference ? ` · ${batch.reference}` : ""}</div></TableCell>
                                        <TableCell>{batch.count.toLocaleString("en-IN")}<div className="font-mono text-xs text-gray-400">{batch.firstSerial}{batch.count > 1 ? ` to ${batch.lastSerial}` : ""}</div></TableCell>
                                        <TableCell className="whitespace-nowrap">{dayLabel(batch.manufacturedOn)}</TableCell>
                                        <TableCell className="whitespace-nowrap">{monthsLabel(batch.warrantyMonths)}</TableCell>
                                        <TableCell>
                                            <div className="flex justify-end gap-2">
                                                <Button size="sm" variant="outline" className={OUTLINE} onClick={() => void downloadBatch(batch).then(setError)}><Download className="mr-1 h-4 w-4" />Excel</Button>
                                                {isAdmin && <ConfirmButton label="Remove" confirmLabel={`Remove ${count(batch.count, "serial")}?`} onConfirm={() => void remove(batch)} />}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}

export function MissesPanel({ brandId }: { brandId: string }) {
    const [misses, setMisses] = useState<MissView[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        void api<{ misses: MissView[] }>(`/misses?brandId=${brandId}`).then((result) => (result.ok ? setMisses(result.data.misses) : setError(result.message)));
    }, [brandId]);
    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardContent className="space-y-4 pt-6">
                <div>
                    <h3 className="font-semibold text-white">Unknown serial numbers</h3>
                    <p className="text-sm text-gray-400">Checked by customers but not registered: a typing mistake, a unit not entered yet, or a copy sold under your name. Kept for 180 days.</p>
                </div>
                {error && <Problem>{error}</Problem>}
                {misses?.length === 0 && <p className="text-sm text-gray-400">None so far.</p>}
                {misses && misses.length > 0 && (
                    <Table>
                        <TableHeader><TableRow className="border-gray-700">{["Serial number", "Times checked", "Last checked"].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
                        <TableBody>{misses.map((miss) => (
                            <TableRow key={miss.serial} className="border-gray-700 text-gray-200"><TableCell className="font-mono text-white">{miss.serial}</TableCell><TableCell>{miss.count}</TableCell><TableCell>{dayLabel(miss.lastAt)}</TableCell></TableRow>
                        ))}</TableBody>
                    </Table>
                )}
            </CardContent>
        </Card>
    );
}
