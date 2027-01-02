"use client"
import { useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { X, Eye, Edit, Download } from "lucide-react"
import { ServiceRequest, ServiceStatus } from "@/lib/types";
import { exportServiceRequestsToXlsx } from "@/lib/export-service-requests";
import { useToast } from "@/hooks/use-toast";
import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules";

const terminalStatuses = TERMINAL_STATUSES;

interface StatusGroupModalProps {
    status: ServiceStatus;
    statusLabel: string;
    requests: ServiceRequest[];
    onClose: () => void;
    onViewDetails: (request: ServiceRequest) => void;
    onEditDetails: (request: ServiceRequest) => void;
}

export function StatusGroupModal({ status, statusLabel, requests, onClose, onViewDetails, onEditDetails }: StatusGroupModalProps) {
    const { toast } = useToast();

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const matchingItemCount = requests.reduce(
        (sum, req) =>
            sum +
            (req.servicedProducts || []).reduce(
                (pSum, p) =>
                    pSum + (p.items || []).filter((item) => item.status === status).length,
                0
            ),
        0
    );

    const handleExportXlsx = () => {
        const exportedCount = exportServiceRequestsToXlsx({
            requests,
            statusFilter: status,
            title: `Smart Care — ${statusLabel}`,
            fileName: `service_requests_${statusLabel.replace(/\s+/g, "_").toLowerCase()}_${new Date().toISOString().split("T")[0]}.xlsx`,
        });
        if (exportedCount === 0) {
            toast({
                title: "Nothing to export",
                description: `No items with status “${statusLabel}”.`,
                variant: "destructive",
            });
            return;
        }
        toast({
            title: "Export ready",
            description: `Exported ${exportedCount} item${exportedCount === 1 ? "" : "s"} with status “${statusLabel}”.`,
        });
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-6xl max-h-[90vh] flex flex-col bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Service Requests: {statusLabel}</CardTitle>
                            <CardDescription className="text-gray-400">
                                Showing {requests.length} request(s) with {matchingItemCount} item(s) in this status.
                            </CardDescription>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={handleExportXlsx}
                                disabled={matchingItemCount === 0}
                                className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                            >
                                <Download className="h-4 w-4 mr-2" />
                                Export Excel
                            </Button>
                            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                                <X className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="flex-grow overflow-y-auto">
                    <Table>
                        <TableHeader>
                            <TableRow className="hover:bg-gray-700/50 border-gray-700">
                                <TableHead className="text-white">RMA Code</TableHead>
                                <TableHead className="text-white">Requester</TableHead>
                                <TableHead className="text-white">Product(s)</TableHead>
                                <TableHead className="text-white">Matching Items</TableHead>
                                <TableHead className="text-white">Created At</TableHead>
                                <TableHead className="text-right text-white">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {requests.length > 0 ? (
                                requests.map((request) => {
                                    const firstProduct = request.servicedProducts?.[0];
                                    const isLocked = terminalStatuses.includes(request.status) && !!request.digitalApproval;
                                    const matchCount = (request.servicedProducts || []).reduce(
                                        (sum, p) =>
                                            sum + (p.items || []).filter((item) => item.status === status).length,
                                        0
                                    );
                                    return (
                                        <TableRow key={request.id} className="hover:bg-gray-700/50 border-gray-700">
                                            <TableCell className="font-medium text-gray-300">{request.rmaCode}</TableCell>
                                            <TableCell className="text-gray-300">{request.requesterInfo.name}</TableCell>
                                            <TableCell className="text-gray-300">
                                                {firstProduct ? `${firstProduct.productName} ${request.servicedProducts.length > 1 ? `(+${request.servicedProducts.length - 1} more)` : ''}` : 'N/A'}
                                            </TableCell>
                                            <TableCell className="text-gray-300">{matchCount}</TableCell>
                                            <TableCell className="text-gray-300">{new Date(request.createdAt).toLocaleDateString()}</TableCell>
                                            <TableCell className="text-right space-x-2">
                                                <Button variant="outline" size="sm" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent" onClick={() => onViewDetails(request)}>
                                                    <Eye className="h-3 w-3 mr-2" /> View
                                                </Button>
                                                <Button variant="outline" size="sm" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent" onClick={() => onEditDetails(request)} disabled={isLocked}>
                                                    <Edit className="h-3 w-3 mr-2" /> Edit
                                                </Button>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })
                            ) : (
                                <TableRow>
                                    <TableCell colSpan={6} className="text-center text-gray-400">
                                        No service requests found for this status.
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </div>
    )
}
