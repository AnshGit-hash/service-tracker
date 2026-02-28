"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { Loader2, MapPin, User } from "lucide-react"

interface AssignEngineerModalProps {
    request: any; // The OnSiteRequest object
    onClose: () => void;
    onSubmit: () => void;
}

export function AssignEngineerModal({ request, onClose, onSubmit }: AssignEngineerModalProps) {
    const { toast } = useToast();
    const [engineers, setEngineers] = useState<any[]>([]);
    const [selectedEngineer, setSelectedEngineer] = useState<string>("");
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);

    useEffect(() => {
        const fetchEngineers = async () => {
            try {
                const res = await fetch("/api/firm-admin/engineers");
                if (res.ok) {
                    const data = await res.json();
                    setEngineers(data.filter((e: any) => e.status === 'active'));
                }
            } catch (e) {
                console.error(e);
            } finally {
                setFetching(false);
            }
        };
        fetchEngineers();
    }, []);

    const handleAssign = async () => {
        if (!selectedEngineer) return;
        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/assign`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ engineerId: selectedEngineer })
            });

            if (!res.ok) throw new Error("Failed to assign engineer.");

            toast({ title: "Assigned", description: "Engineer has been notified." });
            onSubmit();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="bg-gray-800 text-white border-gray-700">
                <DialogHeader>
                    <DialogTitle>Assign Engineer</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Customer Location: <span className="text-white font-medium">{request.customerDetails.address}</span>
                    </DialogDescription>
                </DialogHeader>

                <div className="py-4 space-y-4">
                    {fetching ? (
                        <div className="text-center text-gray-400">Loading engineers...</div>
                    ) : engineers.length === 0 ? (
                        <div className="text-center text-red-400">No active engineers found. Please enroll one first.</div>
                    ) : (
                        <div className="space-y-2">
                            <label className="text-sm text-gray-400">Select Engineer</label>
                            <Select onValueChange={setSelectedEngineer}>
                                <SelectTrigger className="bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Choose an engineer..." />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-700 text-white max-h-[200px]">
                                    {engineers.map((eng) => (
                                        <SelectItem key={eng._id} value={eng._id}>
                                            <div className="flex flex-col text-left">
                                                <span className="font-medium flex items-center"><User className="h-3 w-3 mr-2"/> {eng.name}</span>
                                                <span className="text-xs text-gray-400 flex items-center ml-5"><MapPin className="h-3 w-3 mr-1"/> {eng.address}</span>
                                            </div>
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                </div>

                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} className="text-gray-400 hover:text-white">Cancel</Button>
                    <Button onClick={handleAssign} disabled={loading || !selectedEngineer} className="bg-blue-600 hover:bg-blue-700">
                        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Confirm Assignment"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}