"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { X, Eye, Edit } from "lucide-react"
import { useAuth } from "@/components/auth-provider" // **NEW**: Import useAuth

// **MODIFIED**: Added 'closed' status to align with the dashboard's type
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";

// **NEW**: Define terminal statuses to disable edit button for employees
const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];

interface StatusUpdate {
    id: string;
    status: string;
    updatedAt: string;
    updatedBy: string;
    details: Record<string, any>;
    editedAt?: string;
    editedBy?: string;
}

interface ServicedProduct {
    productId: string;
    productName: string;
    model: string;
    companyId: string;
    companyName: string;
    serviceCharge: number;
    quantity: number;
    serialNumbers: string[];
    purchaseDate: string;
    inWarranty: boolean;
}

// **MODIFIED**: This interface now matches the one in employee-dashboard.tsx
interface ServiceRequest {
    id: string;
    rmaCode: string;
    requesterType: 'customer' | 'dealer';
    requesterInfo: {
        name?: string;
        phone?: string;
        address?: string;
        dealerId?: string;
    };
    servicedProducts: ServicedProduct[];
    problemDescription: string;
    firmBilledWith: string;
    status: ServiceStatus; // This now includes 'closed'
    statusUpdates: StatusUpdate[];
    estimatedCost?: number | null;
    finalCost?: number | null;
    billImage?: string | null;
    billReferenceNo?: string | null;
    createdAt: string;
    updatedAt: string;
    createdBy: string;
}


interface StatusGroupModalProps {
    statusLabel: string;
    requests: ServiceRequest[];
    onClose: () => void;
    onViewDetails: (request: ServiceRequest) => void;
    onEditDetails: (request: ServiceRequest) => void;
}

export function StatusGroupModal({ statusLabel, requests, onClose, onViewDetails, onEditDetails }: StatusGroupModalProps) {
    const { user } = useAuth(); // **NEW**: Get user to check role

    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-gray-800 border-gray-700">
                <CardHeader>
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Service Requests: {statusLabel}</CardTitle>
                            <CardDescription className="text-gray-400">
                                Showing all requests with the selected status.
                            </CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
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
                                    // **NEW**: Check if the request is locked for the current user
                                    const isLocked = terminalStatuses.includes(request.status) && user?.role !== 'firmAdmin';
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
                                                    disabled={isLocked} // **MODIFIED**: Disable button if locked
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
