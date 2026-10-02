"use client"

import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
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
    const [expectedVisitAt, setExpectedVisitAt] = useState("");
    const [assignmentNotes, setAssignmentNotes] = useState("");

    useEffect(() => {
        const fetchEngineers = async () => {
            try {
                // Only the engineers of the ticket's own team: its service center, or the firm's own when it has none.
                const team = request.branchId ? String(request.branchId) : "none";
                const res = await fetch(`/api/firm-admin/engineers?branchId=${encodeURIComponent(team)}`);
                if (res.ok) {
                    const data = await res.json();
                    setEngineers(data.filter((engineer: any) => engineer.status === "active"));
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
    }, [toast, request.branchId]);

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
                body: JSON.stringify({
                    engineerId: selectedEngineerId,
                    expectedVisitAt: expectedVisitAt || null,
                    assignmentNotes,
                })
            });

            const data = await res.json().catch(() => ({}));

            if (res.ok) {
                if (data.customerNotified && data.engineerNotified) {
                    toast({ title: "Engineer Assigned", description: "Customer and engineer notified on WhatsApp." });
                } else if (data.notificationSent) {
                    toast({
                        title: "Engineer Assigned",
                        description: data.notificationReason || "Assigned. Some WhatsApp notifications may not have been delivered.",
                    });
                } else {
                    toast({
                        title: "Engineer Assigned",
                        description: data.notificationReason || "Assigned, but WhatsApp notifications were not sent.",
                    });
                }
                onSubmit();
            } else {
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
            <DialogContent className="sm:max-w-[520px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Assign Field Engineer</DialogTitle>
                    <DialogDescription>
                        <span className="text-gray-400">
                            Assign an engineer to ticket <strong className="text-white">{request.ticketId}</strong>{request.branchName ? <> at <strong className="text-white">{request.branchName}</strong></> : null}. Customer and engineer will be notified when WhatsApp is enabled.
                        </span>
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-4">
                    <div className="grid gap-2">
                        <Label className="text-gray-300">Select Engineer</Label>
                        {fetching ? (
                            <div className="text-sm text-gray-500 flex items-center">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading engineers...
                            </div>
                        ) : (
                            <Select value={selectedEngineerId} onValueChange={setSelectedEngineerId}>
                                <SelectTrigger className="bg-gray-800 border-gray-700 text-white">
                                    <SelectValue placeholder="Choose an engineer" />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                    {engineers.length === 0 ? (
                                        <SelectItem value="none" disabled>{request.branchName ? `No active engineers at ${request.branchName}` : "No active engineers found"}</SelectItem>
                                    ) : (
                                        [...engineers].sort((a, b) => (a.activeJobCount || 0) - (b.activeJobCount || 0)).map(eng => (
                                            <SelectItem key={eng._id} value={eng._id}>
                                                {eng.name} ({eng.phone}){eng.area ? ` - ${eng.area}` : ""}{eng.pincode ? ` ${eng.pincode}` : ""}
                                                {" — "}
                                                {eng.activeJobCount || 0} active job{eng.activeJobCount === 1 ? "" : "s"}
                                            </SelectItem>
                                        ))
                                    )}
                                </SelectContent>
                            </Select>
                        )}
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="expectedVisitAt" className="text-gray-300">Expected Visit Time</Label>
                        <Input
                            id="expectedVisitAt"
                            type="datetime-local"
                            value={expectedVisitAt}
                            onChange={(e) => setExpectedVisitAt(e.target.value)}
                            className="bg-gray-800 border-gray-700 text-white"
                        />
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="assignmentNotes" className="text-gray-300">Assignment Notes</Label>
                        <Textarea
                            id="assignmentNotes"
                            value={assignmentNotes}
                            onChange={(e) => setAssignmentNotes(e.target.value)}
                            placeholder="Optional scheduling or access notes..."
                            className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500 min-h-[100px]"
                        />
                    </div>
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={handleAssign} disabled={loading || !selectedEngineerId} className="bg-blue-600 hover:bg-blue-700 text-white">
                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Confirm Assignment
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
