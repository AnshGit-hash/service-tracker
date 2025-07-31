"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { X, Eye, Edit } from "lucide-react"

// Re-using the same interface from the dashboard
interface ServiceRequest {
    id: string
    rmaCode: string
    customerName: string
    productName: string
    createdAt: string
}

interface StatusGroupModalProps {
    statusLabel: string;
    requests: ServiceRequest[];
    onClose: () => void;
    onViewDetails: (request: ServiceRequest) => void;
    // **NEW**: Added a prop to handle the edit action
    onEditDetails: (request: ServiceRequest) => void;
}

export function StatusGroupModal({ statusLabel, requests, onClose, onViewDetails, onEditDetails }: StatusGroupModalProps) {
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
                                <TableHead className="text-white">Customer</TableHead>
                                <TableHead className="text-white">Product</TableHead>
                                <TableHead className="text-white">Created At</TableHead>
                                <TableHead className="text-right text-white">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {requests.length > 0 ? (
                                requests.map((request) => (
                                    <TableRow key={request.id} className="hover:bg-gray-700/50 border-gray-700">
                                        <TableCell className="font-medium text-gray-300">{request.rmaCode}</TableCell>
                                        <TableCell className="text-gray-300">{request.customerName}</TableCell>
                                        <TableCell className="text-gray-300">{request.productName}</TableCell>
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
                                            {/* **NEW**: Added an Edit button */}
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                className="border-gray-600 text-white hover:bg-gray-600 bg-transparent"
                                                onClick={() => onEditDetails(request)}
                                            >
                                                <Edit className="h-3 w-3 mr-2" />
                                                Edit
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))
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
