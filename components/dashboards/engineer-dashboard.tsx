"use client"

import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { LogOut, MapPin, Phone, Clock, Play, Pause, CheckCircle, RefreshCw, Box, Wrench, Search } from "lucide-react"
import { EngineerStatusModal } from "@/components/modals/engineer-status-modal"
import { CloseOnSiteRequestModal } from "../modals/cloase-on-site-request-modal"

export function EngineerDashboard() {
    const { user, logout } = useAuth();
    const { toast } = useToast();
    const [requests, setRequests] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    
    // Modal States
    const [statusModal, setStatusModal] = useState<{ req: any, status: string } | null>(null);
    const [closureModal, setClosureModal] = useState<any | null>(null);

    const fetchRequests = async () => {
        setLoading(true);
        try {
            const res = await fetch("/api/on-site/requests");
            if (res.ok) {
                setRequests(await res.json());
            }
        } catch (e) {
            console.error(e);
            toast({ title: "Error", description: "Failed to load tasks.", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchRequests();
    }, []);

    const statusColors: any = {
        assigned: "bg-blue-500",
        engineer_en_route: "bg-yellow-500",
        work_in_progress: "bg-purple-500",
        on_hold: "bg-orange-500",
        closed: "bg-green-500"
    };

    const formatStatus = (s: string) => s.replace(/_/g, " ").toUpperCase();
    const activeCount = requests.filter((req) => req.status !== "closed").length;
    const inProgressCount = requests.filter((req) => req.status === "work_in_progress").length;
    const holdCount = requests.filter((req) => req.status === "on_hold").length;
    const filteredRequests = useMemo(() => {
        if (!searchTerm.trim()) return requests;
        const query = searchTerm.toLowerCase().trim();
        return requests.filter((req) =>
            req.ticketId?.toLowerCase().includes(query) ||
            req.customerDetails?.name?.toLowerCase().includes(query) ||
            req.customerDetails?.phone?.toLowerCase().includes(query) ||
            req.customerDetails?.alternatePhone?.toLowerCase().includes(query) ||
            req.customerDetails?.address?.toLowerCase().includes(query) ||
            req.customerDetails?.pincode?.toLowerCase().includes(query) ||
            req.productDetails?.name?.toLowerCase().includes(query) ||
            req.productDetails?.model?.toLowerCase().includes(query) ||
            req.productDetails?.serialNumber?.toLowerCase().includes(query) ||
            req.productDetails?.problemDescription?.toLowerCase().includes(query)
        );
    }, [requests, searchTerm]);

    return (
        <div className="min-h-screen bg-[radial-gradient(circle_at_top,_rgba(37,99,235,0.15),_transparent_35%),linear-gradient(180deg,#030712_0%,#0b1120_100%)] text-white pb-20">
            <header className="border-b border-white/10 bg-gray-950/80 backdrop-blur-xl sticky top-0 z-10">
                <div className="p-4 space-y-4">
                    <div className="flex justify-between items-center">
                        <div>
                            <p className="text-[11px] uppercase tracking-[0.25em] text-blue-300/80">Field Service Console</p>
                            <h1 className="text-xl font-semibold text-white">My Visits</h1>
                            <p className="text-sm text-gray-400">Welcome back, {user?.name}</p>
                        </div>
                        <div className="flex gap-2">
                            <Button size="icon" variant="outline" className="h-9 w-9 border-white/10 bg-white/5 hover:bg-white/10" onClick={fetchRequests}>
                                <RefreshCw className="h-4 w-4 text-white" />
                            </Button>
                            <Button size="icon" variant="outline" className="h-9 w-9 border-white/10 bg-white/5 hover:bg-white/10" onClick={logout}>
                                <LogOut className="h-4 w-4 text-red-300" />
                            </Button>
                        </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                            <div className="text-[11px] uppercase tracking-wide text-gray-400">Active</div>
                            <div className="mt-1 text-2xl font-semibold text-white">{activeCount}</div>
                        </div>
                        <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                            <div className="text-[11px] uppercase tracking-wide text-gray-400">Working</div>
                            <div className="mt-1 text-2xl font-semibold text-white">{inProgressCount}</div>
                        </div>
                        <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                            <div className="text-[11px] uppercase tracking-wide text-gray-400">On Hold</div>
                            <div className="mt-1 text-2xl font-semibold text-white">{holdCount}</div>
                        </div>
                    </div>
                </div>
            </header>

            <main className="p-4 space-y-4">
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
                    <Input
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Search by ticket, customer, phone, address, product, or issue..."
                        className="pl-10 bg-white/5 border-white/10 text-white placeholder:text-gray-500"
                    />
                </div>
                {loading ? (
                    <div className="text-center text-gray-500 mt-10">Loading tasks...</div>
                ) : filteredRequests.length === 0 ? (
                    <div className="text-center p-10 border border-dashed border-white/10 rounded-2xl bg-white/5 text-gray-500 mt-4">
                        <Box className="mx-auto h-12 w-12 opacity-50 mb-2"/>
                        <p>No matching on-site tasks.</p>
                    </div>
                ) : (
                    filteredRequests.map((req) => (
                        <Card key={req._id} className="bg-white/5 border-white/10 shadow-[0_24px_60px_rgba(0,0,0,0.35)] backdrop-blur-sm overflow-hidden">
                            <div className="h-1 w-full bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400" />
                            <CardHeader className="pb-3">
                                <div className="flex justify-between items-start">
                                    <div>
                                        <CardTitle className="text-lg text-white">{req.customerDetails.name}</CardTitle>
                                        <CardDescription className="text-xs text-gray-400 tracking-[0.18em] uppercase">{req.ticketId}</CardDescription>
                                    </div>
                                    <Badge className={`${statusColors[req.status] || "bg-gray-600"} text-[10px] shadow-sm`}>
                                        {formatStatus(req.status)}
                                    </Badge>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                <div className="grid gap-3 text-sm">
                                    {req.assignmentDetails?.expectedVisitAt && (
                                        <div className="flex items-center rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                            <Clock className="h-4 w-4 mr-2 text-yellow-400 shrink-0"/>
                                            <span>Scheduled: {new Date(req.assignmentDetails.expectedVisitAt).toLocaleString()}</span>
                                        </div>
                                    )}
                                    <div className="flex items-start rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                        <MapPin className="h-4 w-4 mr-2 mt-0.5 text-blue-400 shrink-0"/>
                                        <span>{req.customerDetails.address}{req.customerDetails.pincode ? ` - ${req.customerDetails.pincode}` : ""}</span>
                                    </div>
                                    <div className="flex items-center rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                        <Phone className="h-4 w-4 mr-2 text-green-400 shrink-0"/>
                                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                                            <a href={`tel:${req.customerDetails.phone}`} className="underline decoration-dotted">
                                                {req.customerDetails.phone}
                                            </a>
                                            {req.customerDetails.alternatePhone && (
                                                <a href={`tel:${req.customerDetails.alternatePhone}`} className="underline decoration-dotted text-gray-400">
                                                    Alt: {req.customerDetails.alternatePhone}
                                                </a>
                                            )}
                                        </div>
                                    </div>
                                    <div className="rounded-2xl bg-gray-950/70 border border-white/5 p-3 text-sm text-gray-300">
                                        <div className="text-[11px] uppercase tracking-wide text-gray-500 mb-1">Reported Issue</div>
                                        <div>{req.productDetails.problemDescription}</div>
                                        <br/>
                                        <div className="text-[11px] uppercase tracking-wide text-gray-500 mb-1">Product</div>
                                        <div>{req.productDetails.name}</div>
                                        {req.productDetails.serialNumber && (
                                            <div className="text-xs text-gray-500 mt-1">Serial: {req.productDetails.serialNumber}</div>
                                        )}
                                        {req.escalatedToRma && (
                                            <>
                                                <br/>
                                                <div className="text-[11px] uppercase tracking-wide text-orange-300 mb-1">Escalation</div>
                                                <div className="text-orange-300">{req.escalatedToRma}</div>
                                            </>
                                        )}
                                    </div>
                                </div>

                                {req.status !== 'closed' && !req.escalatedToRma && (
                                    <div className="grid grid-cols-2 gap-2 pt-1">
                                        {req.status === 'assigned' && (
                                            <Button className="w-full rounded-xl bg-yellow-500 text-black hover:bg-yellow-400 font-medium" onClick={() => setStatusModal({ req, status: 'engineer_en_route' })}>
                                                <Play className="mr-2 h-4 w-4"/> Start Travel
                                            </Button>
                                        )}
                                        {req.status === 'engineer_en_route' && (
                                            <Button className="w-full rounded-xl bg-cyan-500 text-black hover:bg-cyan-400 font-medium" onClick={() => setStatusModal({ req, status: 'work_in_progress' })}>
                                                <Wrench className="mr-2 h-4 w-4"/> Start Work
                                            </Button>
                                        )}
                                        {req.status === 'work_in_progress' && (
                                            <>
                                                <Button variant="outline" className="rounded-xl border-orange-500/40 text-orange-300 bg-transparent hover:bg-orange-500/10" onClick={() => setStatusModal({ req, status: 'on_hold' })}>
                                                    <Pause className="mr-2 h-4 w-4"/> Hold
                                                </Button>
                                                <Button className="rounded-xl bg-emerald-500 text-black hover:bg-emerald-400 font-medium" onClick={() => setClosureModal(req)}>
                                                    <CheckCircle className="mr-2 h-4 w-4"/> Finish
                                                </Button>
                                            </>
                                        )}
                                        {req.status === 'on_hold' && (
                                            <Button className="col-span-2 rounded-xl bg-blue-500 text-black hover:bg-blue-400 font-medium" onClick={() => setStatusModal({ req, status: 'work_in_progress' })}>
                                                <Play className="mr-2 h-4 w-4"/> Resume Work
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    ))
                )}
            </main>

            {statusModal && (
                <EngineerStatusModal 
                    request={statusModal.req} 
                    newStatus={statusModal.status} 
                    onClose={() => setStatusModal(null)} 
                    onSubmit={() => { setStatusModal(null); fetchRequests(); }} 
                />
            )}

            {closureModal && (
                <CloseOnSiteRequestModal 
                    request={closureModal} 
                    onClose={() => setClosureModal(null)} 
                    onSubmit={() => { setClosureModal(null); fetchRequests(); }} 
                />
            )}
        </div>
    );
}
