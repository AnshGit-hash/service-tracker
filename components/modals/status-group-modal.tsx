"use client"
import { useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { X, Eye, Edit, Download } from "lucide-react"
import * as XLSX from "xlsx";

// --- Interfaces (Updated) ---
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";
const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];

interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    serviceCharge: number;
    status: ServiceStatus; // Added the missing status property
}

interface ServicedProduct {
    productId: string;
    productName: string;
    modelNo: string;
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItem[];
}

// --- CHANGE: Updated ServiceRequest interface ---
interface ServiceRequest {
    id: string;
    rmaCode: string;
    requesterInfo: {
        _id: string;
        name?: string;
        phone?: string;
        address?: string;
        email?: string;
        type: 'customer' | 'dealer';
    };
    servicedProducts: ServicedProduct[];
    status: ServiceStatus;
    statusUpdates: StatusUpdate[];
    billImage?: string | null;
    billReferenceNo?: string | null;
    createdAt: string;
    updatedAt: string;
    createdBy: string;
    overallServiceCharge?: number;
    rmaSlipUrl?: string | null;
    finalChallanUrl?: string | null;
}

interface StatusUpdate {
    id: string;
    status: string;
    updatedAt: string;
    updatedBy: string;
    details: Record<string, any>;
    editedAt?: string;
    editedBy?: string;
}

interface StatusGroupModalProps {
    statusLabel: string;
    requests: ServiceRequest[];
    onClose: () => void;
    onViewDetails: (request: ServiceRequest) => void;
    onEditDetails: (request: ServiceRequest) => void;
}

export function StatusGroupModal({ statusLabel, requests, onClose, onViewDetails, onEditDetails }: StatusGroupModalProps) {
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

    const handleExportXlsx = () => {
        const rows = requests.flatMap(req =>
            req.servicedProducts.flatMap(p =>
                p.items.map(item => ({
                    "RMA Code": req.rmaCode,
                    "Overall Status": req.status,
                    "Item Status": item.status, // Added item status to the export
                    "Requester Type": req.requesterInfo.type,
                    "Requester Name": req.requesterInfo.name || 'N/A',
                    "Requester Phone": req.requesterInfo.phone || 'N/A',
                    "Product Name": p.productName,
                    "Model": p.modelNo,
                    "Serial Number": item.serialNumber,
                    "Problem": item.problemDescription,
                    "Purchase Date": item.purchaseDate ? new Date(item.purchaseDate).toLocaleDateString() : 'N/A',
                    "In Warranty": item.inWarranty ? 'Yes' : 'No',
                    "Item Service Charge": item.serviceCharge || 0,
                    "Overall Service Charge": req.overallServiceCharge || 0,
                    "Created Date": new Date(req.createdAt).toLocaleString(),
                    "Last Updated": new Date(req.updatedAt).toLocaleString(),
                    "Bill Reference No.": req.billReferenceNo || 'N/A',
                    "RMA Slip URL": req.rmaSlipUrl || 'N/A',
                    "Final Challan URL": req.finalChallanUrl || 'N/A',
                }))
            )
        );

        const headers = [
            "RMA Code", "Overall Status", "Item Status", "Requester Type", "Requester Name", "Requester Phone",
            "Product Name", "Model", "Serial Number", "Problem", "Purchase Date", "In Warranty",
            "Item Service Charge", "Overall Service Charge",
            "Created Date", "Last Updated", "Bill Reference No.",
            "RMA Slip URL", "Final Challan URL"
        ];

        const workbook = XLSX.utils.book_new();
        const worksheet = XLSX.utils.json_to_sheet(rows, { header: headers });

        worksheet['!cols'] = [
            { wch: 15 }, { wch: 20 }, { wch: 20 }, { wch: 15 }, { wch: 25 }, { wch: 15 },
            { wch: 30 }, { wch: 25 }, { wch: 25 }, { wch: 40 }, { wch: 15 }, { wch: 12 },
            { wch: 18 }, { wch: 20 }, { wch: 20 }, { wch: 20 }, { wch: 20 },
            { wch: 50 }, { wch: 50 }
        ];

        XLSX.utils.book_append_sheet(workbook, worksheet, "Service Requests");
        XLSX.writeFile(workbook, `service_requests_${statusLabel.replace(/\s+/g, '_').toLowerCase()}.xlsx`);
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-6xl max-h-[90vh] flex flex-col bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Service Requests: {statusLabel}</CardTitle>
                            <CardDescription className="text-gray-400">
                                Showing {requests.length} request(s) with the selected status.
                            </CardDescription>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button variant="outline" size="sm" onClick={handleExportXlsx} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">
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
                                <TableHead className="text-white">Created At</TableHead>
                                <TableHead className="text-right text-white">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {requests.length > 0 ? (
                                requests.map((request) => {
                                    const firstProduct = request.servicedProducts?.[0];
                                    const isLocked = terminalStatuses.includes(request.status);
                                    return (
                                        <TableRow key={request.id} className="hover:bg-gray-700/50 border-gray-700">
                                            <TableCell className="font-medium text-gray-300">{request.rmaCode}</TableCell>
                                            <TableCell className="text-gray-300">{request.requesterInfo.name}</TableCell>
                                            <TableCell className="text-gray-300">
                                                {firstProduct ? `${firstProduct.productName} ${request.servicedProducts.length > 1 ? `(+${request.servicedProducts.length - 1} more)` : ''}` : 'N/A'}
                                            </TableCell>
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
                                    <TableCell colSpan={5} className="text-center text-gray-400">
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