"use client"

import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface AssignInstallationEngineersModalProps {
    installation: any;
    onClose: () => void;
    onSubmit: () => void;
}

const MAX_ENGINEERS = 2;

export function AssignInstallationEngineersModal({ installation, onClose, onSubmit }: AssignInstallationEngineersModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [engineers, setEngineers] = useState<any[]>([]);
    const [selectedIds, setSelectedIds] = useState<string[]>(
        (installation.assignedEngineers || []).map((e: any) => e.engineerId?.toString?.() || e.engineerId)
    );

    useEffect(() => {
        const fetchEngineers = async () => {
            try {
                const res = await fetch("/api/firm-admin/engineers");
                if (res.ok) {
                    const data = await res.json();
                    setEngineers(data.filter((eng: any) => eng.status === "active"));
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

    const toggleEngineer = (id: string) => {
        setSelectedIds((prev) => {
            if (prev.includes(id)) return prev.filter((x) => x !== id);
            if (prev.length >= MAX_ENGINEERS) {
                toast({ title: "Limit Reached", description: `At most ${MAX_ENGINEERS} engineers can be assigned to an installation.`, variant: "destructive" });
                return prev;
            }
            return [...prev, id];
        });
    };

    const handleAssign = async () => {
        if (selectedIds.length === 0) {
            toast({ title: "Validation Error", description: "Select at least one engineer.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/installation/requests/${installation._id}/assign`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ engineerIds: selectedIds }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                toast({ title: "Engineers Assigned", description: "Installation assigned successfully." });
                onSubmit();
            } else {
                toast({ title: "Error", description: data.error || "Failed to assign engineers.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[480px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Assign Engineers</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Pick up to {MAX_ENGINEERS} engineers for installation {installation.installationCode}.
                    </DialogDescription>
                </DialogHeader>

                <div className="py-2">
                    {fetching ? (
                        <div className="text-sm text-gray-500 flex items-center">
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading engineers...
                        </div>
                    ) : engineers.length === 0 ? (
                        <p className="text-sm text-gray-500">No active engineers found.</p>
                    ) : (
                        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                            {engineers.map((eng) => (
                                <label key={eng._id} className="flex items-center gap-3 rounded-md border border-gray-700 bg-gray-800/60 p-3 cursor-pointer hover:bg-gray-800">
                                    <input
                                        type="checkbox"
                                        checked={selectedIds.includes(eng._id)}
                                        onChange={() => toggleEngineer(eng._id)}
                                        className="h-4 w-4"
                                    />
                                    <div>
                                        <div className="text-white text-sm">{eng.name} ({eng.phone})</div>
                                        {(eng.area || eng.pincode) && (
                                            <div className="text-xs text-gray-500">{[eng.area, eng.pincode].filter(Boolean).join(" - ")}</div>
                                        )}
                                    </div>
                                </label>
                            ))}
                        </div>
                    )}
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={handleAssign} disabled={loading || selectedIds.length === 0} className="bg-blue-600 hover:bg-blue-700 text-white">
                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Confirm Assignment
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
