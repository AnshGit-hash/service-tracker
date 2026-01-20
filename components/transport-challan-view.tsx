"use client"

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileText, Trash2, Plus, ExternalLink, RefreshCw, Edit } from "lucide-react";
import { CreateTransportChallanModal } from "@/components/modals/create-transport-challan-modal";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { EditTransportChallanModal } from "./modals/edit-transport-challan-modal";

export function TransportChallanView() {
    const { toast } = useToast();
    const [challans, setChallans] = useState<any[]>([]);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [editingChallan, setEditingChallan] = useState<any | null>(null);
    const [loading, setLoading] = useState(true);
    const [regeneratingId, setRegeneratingId] = useState<string | null>(null);

    const fetchChallans = async () => {
        setLoading(true);
        try {
            const res = await fetch('/api/firm-admin/transport-challans');
            if (res.ok) {
                const data = await res.json();
                setChallans(data);
            }
        } catch (error) {
            console.error("Failed to fetch challans", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchChallans();
    }, []);

    const handleDelete = async (id: string) => {
        if (!confirm("Are you sure you want to delete this challan?")) return;
        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${id}`, { method: 'DELETE' });
            if (res.ok) {
                toast({ title: "Deleted", description: "Challan deleted successfully." });
                fetchChallans();
            } else {
                throw new Error("Failed to delete");
            }
        } catch (error) {
            toast({ title: "Error", description: "Could not delete challan.", variant: "destructive" });
        }
    };

    const handleRegeneratePdf = async (challan: any) => {
        setRegeneratingId(challan._id);
        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${challan._id}/regenerate-pdf`, {
                method: 'POST'
            });
            if (!res.ok) throw new Error("Failed to regenerate PDF");
            
            toast({ title: "Success", description: "PDF regenerated successfully." });
            fetchChallans();
        } catch (error) {
            toast({ title: "Error", description: "Could not generate PDF.", variant: "destructive" });
        } finally {
            setRegeneratingId(null);
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h2 className="text-2xl font-bold text-white">Transport Challans</h2>
                <Button onClick={() => setIsCreateModalOpen(true)} className="bg-blue-600 hover:bg-blue-700">
                    <Plus className="mr-2 h-4 w-4" /> Create New Challan
                </Button>
            </div>

            <div className="border border-gray-800 rounded-md bg-gray-900/50">
                <Table>
                    <TableHeader className="bg-gray-800">
                        <TableRow className="border-gray-700 hover:bg-gray-800">
                            <TableHead className="text-gray-300">Challan No</TableHead>
                            <TableHead className="text-gray-300">Date</TableHead>
                            <TableHead className="text-gray-300">Receiver (Service Center)</TableHead>
                            <TableHead className="text-gray-300 text-center">Items</TableHead>
                            <TableHead className="text-gray-300 text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow><TableCell colSpan={5} className="text-center py-8">Loading...</TableCell></TableRow>
                        ) : challans.length === 0 ? (
                            <TableRow><TableCell colSpan={5} className="text-center py-8 text-gray-500">No challans generated yet.</TableCell></TableRow>
                        ) : (
                            challans.map((challan) => (
                                <TableRow key={challan._id} className="border-gray-700 hover:bg-gray-800/50">
                                    <TableCell className="font-medium text-white">{challan.challanNumber}</TableCell>
                                    <TableCell className="text-gray-400">{new Date(challan.createdAt).toLocaleDateString()}</TableCell>
                                    <TableCell className="text-white">
                                        <div className="flex flex-col">
                                            <span>{challan.serviceCenterName}</span>
                                            <span className="text-xs text-gray-500">To: {challan.serviceCenterName}</span>
                                        </div>
                                    </TableCell>
                                    <TableCell className="text-center">
                                        <Badge variant="secondary" className="bg-blue-900/30 text-blue-400 hover:bg-blue-900/50">
                                            {challan.items.length} Items
                                        </Badge>
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-2">
                                            {/* PDF BUTTON */}
                                            {challan.pdfUrl ? (
                                                <Button size="sm" variant="outline" className="h-8 border-gray-600 text-blue-400 hover:text-blue-300" asChild>
                                                    <a href={challan.pdfUrl} target="_blank" rel="noopener noreferrer">
                                                        <FileText className="h-3.5 w-3.5 mr-1" /> View/Print
                                                    </a>
                                                </Button>
                                            ) : (
                                                <Button 
                                                    size="sm" 
                                                    variant="outline" 
                                                    className="h-8 border-gray-600 text-yellow-500"
                                                    onClick={() => handleRegeneratePdf(challan)}
                                                    disabled={regeneratingId === challan._id}
                                                >
                                                    {regeneratingId === challan._id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "Generate PDF"}
                                                </Button>
                                            )}

                                            {/* EDIT BUTTON */}
                                            <Button 
                                                size="sm" 
                                                variant="ghost" 
                                                className="h-8 text-gray-400 hover:text-white hover:bg-gray-800"
                                                onClick={() => setEditingChallan(challan)}
                                            >
                                                <Edit className="h-4 w-4" />
                                            </Button>

                                            {/* DELETE BUTTON */}
                                            <Button size="sm" variant="ghost" className="h-8 text-red-500 hover:bg-red-900/20 hover:text-red-400" onClick={() => handleDelete(challan._id)}>
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))
                        )}
                    </TableBody>
                </Table>
            </div>

            {isCreateModalOpen && (
                <CreateTransportChallanModal 
                    onClose={() => setIsCreateModalOpen(false)} 
                    onSuccess={fetchChallans} 
                />
            )}
            
            {editingChallan && (
                <EditTransportChallanModal
                    challan={editingChallan}
                    onClose={() => setEditingChallan(null)}
                    onSuccess={fetchChallans}
                />
            )}
        </div>
    );
}