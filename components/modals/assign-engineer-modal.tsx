"use client"

import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface AssignEngineerModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
}

export function AssignEngineerModal({ request, onClose, onSubmit }: AssignEngineerModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [engineers, setEngineers] = useState<any[]>([]);
    const [selectedEngineerId, setSelectedEngineerId] = useState<string>("");

    useEffect(() => {
        const fetchEngineers = async () => {
            try {
                // Assuming you have a standard GET route for engineers. 
                // Adjust this endpoint if your firm's engineers API is different.
                const res = await fetch("/api/firm-admin/engineers");
                if (res.ok) {
                    const data = await res.json();
                    setEngineers(data);
                } else {
                    toast({ title: "Error", description: "Failed to load engineers.", variant: "destructive" });
                }
            } catch (error) {
                toast({ title: "Error", description: "Network error fetching engineers.", variant: "destructive" });
            } finally {
                setFetching(false);
            }
        };
        fetchEngineers();
    }, [toast]);

    const handleAssign = async () => {
        if (!selectedEngineerId) {
            toast({ title: "Validation Error", description: "Please select an engineer.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/assign`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ engineerId: selectedEngineerId })
            });

            if (res.ok) {
                toast({ title: "Engineer Assigned", description: "The engineer and customer have been notified." });
                onSubmit();
            } else {
                const data = await res.json();
                toast({ title: "Error", description: data.error || "Failed to assign engineer.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[425px] bg-white text-gray-900 dark:bg-gray-900 dark:text-white">
                <DialogHeader>
                    <DialogTitle>Assign Field Engineer</DialogTitle>
                    <DialogDescription>
                        Assign an engineer to ticket <strong className="text-gray-900 dark:text-white">{request.ticketId}</strong>.
                    </DialogDescription>
                </DialogHeader>
                
                <div className="grid gap-4 py-4">
                    <div className="grid gap-2">
                        <Label>Select Engineer</Label>
                        {fetching ? (
                            <div className="text-sm text-gray-500 flex items-center">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading engineers...
                            </div>
                        ) : (
                            <Select value={selectedEngineerId} onValueChange={setSelectedEngineerId}>
                                <SelectTrigger>
                                    <SelectValue placeholder="Choose an engineer" />
                                </SelectTrigger>
                                <SelectContent>
                                    {engineers.length === 0 ? (
                                        <SelectItem value="none" disabled>No engineers found</SelectItem>
                                    ) : (
                                        engineers.map(eng => (
                                            <SelectItem key={eng._id} value={eng._id}>
                                                {eng.name} ({eng.phone})
                                            </SelectItem>
                                        ))
                                    )}
                                </SelectContent>
                            </Select>
                        )}
                    </div>
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
                    <Button onClick={handleAssign} disabled={loading || !selectedEngineerId} className="bg-blue-600 hover:bg-blue-700 text-white">
                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Confirm Assignment
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}