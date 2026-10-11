"use client"

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { X, ArrowRight } from "lucide-react";
import { formatDateDisplay } from "@/lib/utils";
import { AnchorSummary } from "@/components/serial-anchor/anchor-summary";
import type { AnchorCorrectionResult, SerialAnchorView } from "@/hooks/use-serial-anchor";

interface HistoryHop {
    rmaCode: string;
    contactName: string;
    eventDate: string;
    fromSerial: string;
    toSerial: string;
    fromPurchaseDate: string | null;
}

interface SerialHistoryModalProps {
    serialNumber: string;
    hops: HistoryHop[];
    /** Purchase-date anchor of this serial (absent when locking is off). */
    anchor?: SerialAnchorView | null;
    onAnchorCorrected?: (result: AnchorCorrectionResult) => void;
    onClose: () => void;
}

export function SerialHistoryModal({ serialNumber, hops, anchor, onAnchorCorrected, onClose }: SerialHistoryModalProps) {
    return (
        <div className="fixed inset-0 bg-black bg-opacity-70 flex items-center justify-center p-4 z-[80]" onClick={onClose}>
            <Card className="w-full max-w-2xl bg-gray-800 border-gray-700 max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white text-base">Replacement History</CardTitle>
                            <p className="text-xs text-gray-400 mt-1 font-mono">{serialNumber}</p>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="overflow-y-auto space-y-3">
                    <AnchorSummary anchor={anchor} onCorrected={onAnchorCorrected} />
                    {hops.length === 0 ? (
                        <p className="text-sm text-gray-400">No history found for this serial number.</p>
                    ) : (
                        hops.map((hop, i) => (
                            <div key={i} className="rounded-md border border-gray-700 bg-gray-900/50 p-3 text-sm">
                                <div className="flex justify-between items-start gap-3">
                                    <div className="space-y-1">
                                        <p className="text-white font-mono text-xs flex items-center gap-1.5">
                                            {hop.fromSerial || <span className="text-gray-500 italic">unknown</span>}
                                            <ArrowRight className="h-3 w-3 text-gray-500 shrink-0" />
                                            {hop.toSerial}
                                        </p>
                                        <p className="text-gray-400 text-xs">
                                            Customer: <span className="text-gray-200">{hop.contactName}</span>
                                        </p>
                                        <p className="text-gray-400 text-xs">
                                            RMA: <span className="font-mono text-gray-200">{hop.rmaCode}</span>
                                        </p>
                                        {hop.fromPurchaseDate && (
                                            <p className="text-gray-400 text-xs">
                                                Recorded purchase date: <span className="text-gray-200">{formatDateDisplay(hop.fromPurchaseDate)}</span>
                                            </p>
                                        )}
                                    </div>
                                    <p className="text-gray-500 text-xs whitespace-nowrap shrink-0">{formatDateDisplay(hop.eventDate)}</p>
                                </div>
                            </div>
                        ))
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
