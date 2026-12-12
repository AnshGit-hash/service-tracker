"use client";

// components/owner/inquiries-panel.tsx
// Administration > Inquiries: the firm's own inbox (GET /api/firm-admin/inquiries, PUT /api/firm-admin/inquiries/[id] { status }).
// Single-firm with public tracking only; a 404 means the feature is off or not built yet, and the panel says so.

import { CheckCircle, MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { ownerRequest, useOwnerResource } from "./api";
import { formatDate } from "./logic";
import { PanelEmpty, PanelError, PanelLoading, PanelUnavailable } from "./panel-states";
import type { FirmInquiry } from "./types";

const STATUS_CLASS: Record<string, string> = {
    pending: "border-yellow-600/50 text-yellow-300 bg-yellow-500/10",
    contacted: "border-blue-600/50 text-blue-300 bg-blue-500/10",
    resolved: "border-green-600/50 text-green-400 bg-green-500/10",
};

export function InquiriesPanel() {
    const { toast } = useToast();
    const { state, reload } = useOwnerResource<FirmInquiry[]>("/api/firm-admin/inquiries");

    const setStatus = async (inquiry: FirmInquiry, status: "contacted" | "resolved") => {
        const result = await ownerRequest("PUT", `/api/firm-admin/inquiries/${inquiry._id}`, { status });
        if (result.ok) {
            toast({ title: "Inquiry updated", description: `${inquiry.name}: ${status}` });
            reload();
        } else toast({ title: "Could not update the inquiry", description: result.message, variant: "destructive" });
    };

    return (
        <section aria-labelledby="inquiries-title" className="space-y-4">
            <div>
                <h2 id="inquiries-title" className="text-xl font-semibold text-white">Inquiries</h2>
                <p className="text-sm text-gray-400">Messages people send from your public tracking page.</p>
            </div>
            {state.kind === "loading" && <PanelLoading label="Loading inquiries" />}
            {state.kind === "error" && <PanelError message={state.message} onRetry={reload} />}
            {state.kind === "unavailable" && <PanelUnavailable title="Inquiries are not available">Inquiries need public tracking in your license, or are coming in this release.</PanelUnavailable>}
            {state.kind === "ready" && (
                !Array.isArray(state.data) || state.data.length === 0 ? (
                    <PanelEmpty>No inquiries yet.</PanelEmpty>
                ) : (
                    <Card className="bg-gray-800 border-gray-700">
                        <CardContent className="p-0 overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-gray-700 hover:bg-transparent">
                                        <TableHead className="text-white">Date</TableHead>
                                        <TableHead className="text-white">From</TableHead>
                                        <TableHead className="text-white">Message</TableHead>
                                        <TableHead className="text-white">Status</TableHead>
                                        <TableHead className="text-white text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {state.data.map((inq) => (
                                        <TableRow key={inq._id} className="border-gray-700 hover:bg-gray-700/40">
                                            <TableCell className="text-gray-300 whitespace-nowrap">{formatDate(inq.createdAt)}</TableCell>
                                            <TableCell className="text-gray-300"><div className="text-white">{inq.name}</div><div className="text-xs text-gray-500">{inq.phone || inq.email}</div></TableCell>
                                            <TableCell className="text-gray-300 max-w-md whitespace-pre-wrap break-words">{inq.message}</TableCell>
                                            <TableCell><Badge variant="outline" className={STATUS_CLASS[inq.status] ?? ""}>{inq.status}</Badge></TableCell>
                                            <TableCell>
                                                {inq.status !== "resolved" && (
                                                    <div className="flex justify-end gap-1">
                                                        {inq.status !== "contacted" && <Button variant="ghost" size="icon" aria-label={`Mark ${inq.name} contacted`} title="Mark contacted" onClick={() => setStatus(inq, "contacted")} className="text-blue-400 hover:bg-gray-700"><MessageCircle className="h-4 w-4" /></Button>}
                                                        <Button variant="ghost" size="icon" aria-label={`Mark ${inq.name} resolved`} title="Mark resolved" onClick={() => setStatus(inq, "resolved")} className="text-green-400 hover:bg-gray-700"><CheckCircle className="h-4 w-4" /></Button>
                                                    </div>
                                                )}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                )
            )}
        </section>
    );
}
