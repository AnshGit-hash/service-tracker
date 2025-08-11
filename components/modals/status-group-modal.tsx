"use client"
import { useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { X, Eye, Edit, Download } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import * as XLSX from "xlsx"; // **NEW**: Import the xlsx library

// Interfaces (ensure these match your dashboard)
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";
const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];
interface StatusUpdate { id: string; status: string; updatedAt: string; updatedBy: string; details: Record<string, any>; editedAt?: string; editedBy?: string; }
interface ServicedProduct { productId: string; productName: string; model: string; companyId: string; companyName: string; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean; }
interface ServiceRequest { id: string; rmaCode: string; requesterType: 'customer' | 'dealer'; requesterInfo: { name?: string; phone?: string; address?: string; dealerId?: string; email?: string; }; servicedProducts: ServicedProduct[]; problemDescription: string; firmBilledWith: string; status: ServiceStatus; statusUpdates: StatusUpdate[]; billImage?: string | null; billReferenceNo?: string | null; createdAt: string; updatedAt: string; createdBy: string; }

interface StatusGroupModalProps {
    statusLabel: string;
    requests: ServiceRequest[];
    onClose: () => void;
    onViewDetails: (request: ServiceRequest) => void;
    onEditDetails: (request: ServiceRequest) => void;
}

export function StatusGroupModal({ statusLabel, requests, onClose, onViewDetails, onEditDetails }: StatusGroupModalProps) {
    const { user } = useAuth();

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };

        // Add event listener when the modal is mounted
        document.addEventListener('keydown', handleKeyDown);

        // Remove event listener when the modal is unmounted
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    // **MODIFIED**: This function now generates an XLSX file instead of a CSV.
    const handleExportXlsx = () => {
        const headers = [
            "RMA Code", "Status", "Requester Type", "Requester Name", "Requester Phone", "Requester Email", "Requester Address",
            "Products", "Problem Description", "Created Date", "Created By", "Last Updated",
            "Bill Reference No.", "Bill Image URL", "RMA Slip URL"
        ];

        const rows = requests.map(req => {
            const domain = typeof window !== 'undefined' ? window.location.origin : '';
            const productsSummary = req.servicedProducts.map(p =>
                `Product: ${p.productName} | Model: ${p.model} | Qty: ${p.quantity} | SNs: [${p.serialNumbers.join(', ')}]`
            ).join('\n'); // Use newline for better readability within a cell in Excel

            return {
                "RMA Code": req.rmaCode,
                "Status": req.status,
                "Requester Type": req.requesterType,
                "Requester Name": req.requesterInfo.name || 'N/A',
                "Requester Phone": req.requesterInfo.phone || 'N/A',
                "Requester Email": req.requesterInfo.email || 'N/A',
                "Requester Address": req.requesterInfo.address || 'N/A',
                "Products": productsSummary,
                "Problem Description": req.problemDescription,
                "Created Date": new Date(req.createdAt).toLocaleString(),
                "Created By": req.createdBy,
                "Last Updated": new Date(req.updatedAt).toLocaleString(),
                "Bill Reference No.": req.billReferenceNo || 'N/A',
                "Bill Image URL": req.billImage ? `${domain}${req.billImage}` : 'N/A',
            };
        });

        // Create a new workbook and a worksheet
        const workbook = XLSX.utils.book_new();
        const worksheet = XLSX.utils.json_to_sheet(rows, { header: headers });

        // Set column widths for better readability
        const colWidths = [
            { wch: 15 }, { wch: 20 }, { wch: 15 }, { wch: 25 }, { wch: 15 }, { wch: 30 }, { wch: 40 },
            { wch: 60 }, { wch: 60 }, { wch: 20 }, { wch: 20 }, { wch: 20 },
            { wch: 15 }, { wch: 15 }, { wch: 20 }, { wch: 50 }, { wch: 50 }
        ];
        worksheet['!cols'] = colWidths;

        // Append the worksheet to the workbook
        XLSX.utils.book_append_sheet(workbook, worksheet, "Service Requests");

        // Generate and trigger the download of the Excel file
        XLSX.writeFile(workbook, `service_requests_${statusLabel.replace(/\s+/g, '_').toLowerCase()}.xlsx`);
    };

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-6xl max-h-[90vh] flex flex-col bg-gray-800 border-gray-700"  onClick={(e) => e.stopPropagation()}>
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
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="border-gray-600 text-white hover:bg-gray-600 bg-transparent"
                                                    onClick={() => onViewDetails(request)}
                                                >
                                                    <Eye className="h-3 w-3 mr-2" />
                                                    View
                                                </Button>
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="border-gray-600 text-white hover:bg-gray-600 bg-transparent"
                                                    onClick={() => onEditDetails(request)}
                                                    disabled={isLocked}
                                                >
                                                    <Edit className="h-3 w-3 mr-2" />
                                                    Edit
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
