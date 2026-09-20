"use client"

import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { LogOut, MapPin, Phone, Clock, Play, Pause, CheckCircle, RefreshCw, Box, Wrench, Search, ArrowUpRight, AlertTriangle, Plus, Upload, Users } from "lucide-react"
import { EngineerStatusModal } from "@/components/modals/engineer-status-modal"
import { OnSiteCheckInModal } from "@/components/modals/on-site-check-in-modal"
import { CloseOnSiteRequestModal } from "../modals/close-on-site-request-modal"
import { EscalateOnSiteModal } from "../modals/escalate-on-site-modal"
import { CreateOnSiteRequestModal } from "@/components/modals/create-on-site-request-modal"
import { InstallationBillUploadModal } from "@/components/modals/installation-bill-upload-modal"
import { InstallationPaymentModal } from "@/components/modals/installation-payment-modal"
import { installationStatusColors, installationStatusLabels } from "@/components/modals/installation-details-modal"
import { getOnSiteUrgency, compareOnSiteRequests } from "@/lib/utils/on-site"

export function EngineerDashboard() {
    const { user, logout } = useAuth();
    const { toast } = useToast();
    const [requests, setRequests] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const canCreateOnSite = user?.permissions?.includes('on-site-create') ?? false;

    // Modal States
    const [statusModal, setStatusModal] = useState<{ req: any, status: string } | null>(null);
    const [checkInModal, setCheckInModal] = useState<any | null>(null);
    const [closureModal, setClosureModal] = useState<any | null>(null);
    const [escalateModal, setEscalateModal] = useState<any | null>(null);
    const [showCreateModal, setShowCreateModal] = useState(false);

    // Installation state
    const [installations, setInstallations] = useState<any[]>([]);
    const [installationsLoading, setInstallationsLoading] = useState(true);
    const [billModal, setBillModal] = useState<any | null>(null);
    const [paymentModal, setPaymentModal] = useState<any | null>(null);
    const [completingId, setCompletingId] = useState<string | null>(null);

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

    const fetchInstallations = async () => {
        setInstallationsLoading(true);
        try {
            const res = await fetch("/api/installation/requests");
            if (res.ok) {
                setInstallations(await res.json());
            }
        } catch (e) {
            console.error(e);
        } finally {
            setInstallationsLoading(false);
        }
    };

    const startInstallationWork = async (installationId: string) => {
        try {
            const res = await fetch(`/api/installation/requests/${installationId}/status`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "in_progress" }),
            });
            if (res.ok) {
                fetchInstallations();
            } else {
                const data = await res.json().catch(() => ({}));
                toast({ title: "Error", description: data.error || "Failed to update status.", variant: "destructive" });
            }
        } catch (e) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        }
    };

    const completeInstallation = async (installation: any) => {
        if (!installation.items?.length) {
            toast({ title: "Cannot Complete", description: "Upload the bill and add items first.", variant: "destructive" });
            return;
        }
        setCompletingId(installation._id);
        try {
            const res = await fetch(`/api/installation/requests/${installation._id}/complete`, { method: "POST" });
            if (res.ok) {
                toast({ title: "Installation Completed", description: "Warranty clock started." });
                fetchInstallations();
            } else {
                const data = await res.json().catch(() => ({}));
                toast({ title: "Error", description: data.error || "Failed to complete installation.", variant: "destructive" });
            }
        } catch (e) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setCompletingId(null);
        }
    };

    useEffect(() => {
        fetchRequests();
        fetchInstallations();
    }, []);

    const statusColors: any = {
        assigned: "bg-blue-500",
        engineer_en_route: "bg-yellow-500",
        work_in_progress: "bg-purple-500",
        on_hold: "bg-orange-500",
        awaiting_part: "bg-amber-500",
        closed: "bg-green-500"
    };

    const formatStatus = (s: string) => s.replace(/_/g, " ").toUpperCase();
    const activeCount = requests.filter((req) => req.status !== "closed").length;
    const inProgressCount = requests.filter((req) => req.status === "work_in_progress").length;
    const holdCount = requests.filter((req) => req.status === "on_hold").length;
    const filteredRequests = useMemo(() => {
        const base = !searchTerm.trim() ? requests : requests.filter((req) => {
            const query = searchTerm.toLowerCase().trim();
            return (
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
        });
        // Whatever needs attention first (overdue visits, then soonest-scheduled) leads
        // the list — an engineer with several jobs today shouldn't have to read every
        // card to find out which one is next or already late.
        return [...base].sort(compareOnSiteRequests);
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
                            {canCreateOnSite && (
                                <Button size="icon" variant="outline" className="h-9 w-9 border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20" onClick={() => setShowCreateModal(true)} title="New On-Site Request">
                                    <Plus className="h-4 w-4 text-blue-300" />
                                </Button>
                            )}
                            <Button size="icon" variant="outline" className="h-9 w-9 border-white/10 bg-white/5 hover:bg-white/10" onClick={() => { fetchRequests(); fetchInstallations(); }}>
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
                    filteredRequests.map((req) => {
                        const urgency = getOnSiteUrgency(req);
                        return (
                        <Card key={req._id} className={`bg-white/5 border-white/10 shadow-[0_24px_60px_rgba(0,0,0,0.35)] backdrop-blur-sm overflow-hidden ${urgency ? "ring-1 ring-red-500/60" : ""}`}>
                            <div className={`h-1 w-full ${urgency ? "bg-red-500" : "bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400"}`} />
                            <CardHeader className="pb-3">
                                <div className="flex justify-between items-start">
                                    <div>
                                        <CardTitle className="text-lg text-white">{req.customerDetails.name}</CardTitle>
                                        <CardDescription className="text-xs text-gray-400 tracking-[0.18em] uppercase">{req.ticketId}</CardDescription>
                                    </div>
                                    <div className="flex flex-col items-end gap-1.5">
                                        <Badge className={`${statusColors[req.status] || "bg-gray-600"} text-[10px] shadow-sm`}>
                                            {formatStatus(req.status)}
                                        </Badge>
                                        {urgency && (
                                            <Badge className="bg-red-600 text-[10px] shadow-sm flex items-center gap-1">
                                                <AlertTriangle className="h-3 w-3" /> {urgency.label}
                                            </Badge>
                                        )}
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                <div className="grid gap-3 text-sm">
                                    {req.assignmentDetails?.expectedVisitAt && (
                                        <div className={`flex items-center rounded-xl bg-black/20 border px-3 py-2 ${urgency ? "border-red-500/40 text-red-300" : "border-white/5 text-gray-300"}`}>
                                            <Clock className="h-4 w-4 mr-2 text-yellow-400 shrink-0"/>
                                            <span>Scheduled: {new Date(req.assignmentDetails.expectedVisitAt).toLocaleString()}</span>
                                        </div>
                                    )}
                                    <a
                                        href={req.siteDetails?.mapLink || `https://maps.google.com/?q=${encodeURIComponent(`${req.customerDetails.address}${req.customerDetails.pincode ? ` ${req.customerDetails.pincode}` : ""}`)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="flex items-start rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300 hover:bg-black/30"
                                    >
                                        <MapPin className="h-4 w-4 mr-2 mt-0.5 text-blue-400 shrink-0"/>
                                        <span className="underline decoration-dotted">{req.customerDetails.address}{req.customerDetails.pincode ? ` - ${req.customerDetails.pincode}` : ""}</span>
                                    </a>
                                    {req.siteDetails?.landmark && (
                                        <div className="rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                            <span className="text-gray-500">Landmark: </span>{req.siteDetails.landmark}
                                        </div>
                                    )}
                                    {(req.siteDetails?.contactName || req.siteDetails?.contactPhone) && (
                                        <div className="flex items-center rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                            <Phone className="h-4 w-4 mr-2 text-emerald-400 shrink-0"/>
                                            <span>
                                                <span className="text-gray-500">Ask for: </span>{req.siteDetails.contactName || "on-site contact"}
                                                {req.siteDetails.contactPhone && <a href={`tel:${req.siteDetails.contactPhone}`} className="ml-2 underline decoration-dotted">{req.siteDetails.contactPhone}</a>}
                                            </span>
                                        </div>
                                    )}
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
                                        {(req.status === 'assigned' || req.status === 'engineer_en_route') && (
                                            <Button className="col-span-2 w-full rounded-xl bg-cyan-500 text-black hover:bg-cyan-400 font-medium" onClick={() => setCheckInModal(req)}>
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
                                        {req.status === 'awaiting_part' && (
                                            <p className="col-span-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                                                Waiting for a part. Use the SmartCare app to check the warranty, request parts and mark a part received.
                                            </p>
                                        )}
                                        {(req.status === 'work_in_progress' || req.status === 'on_hold') && (
                                            <Button variant="outline" className="col-span-2 rounded-xl border-red-500/40 text-red-300 bg-transparent hover:bg-red-500/10" onClick={() => setEscalateModal(req)}>
                                                <ArrowUpRight className="mr-2 h-4 w-4"/> Can&apos;t Fix On-Site — Escalate
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                        );
                    })
                )}

                {installations.length > 0 && (
                    <div className="pt-6 space-y-4">
                        <h2 className="text-lg font-semibold text-white">My Installations</h2>
                        {installationsLoading ? (
                            <div className="text-center text-gray-500">Loading installations...</div>
                        ) : (
                            installations.map((inst) => (
                                <Card key={inst._id} className="bg-white/5 border-white/10 shadow-[0_24px_60px_rgba(0,0,0,0.35)] backdrop-blur-sm overflow-hidden">
                                    <div className="h-1 w-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400" />
                                    <CardHeader className="pb-3">
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <CardTitle className="text-lg text-white">{inst.customerDetails?.name}</CardTitle>
                                                <CardDescription className="text-xs text-gray-400 tracking-[0.18em] uppercase">{inst.installationCode}</CardDescription>
                                            </div>
                                            <Badge className={`${installationStatusColors[inst.status] || "bg-gray-600"} text-[10px] shadow-sm`}>
                                                {installationStatusLabels[inst.status] || inst.status}
                                            </Badge>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="space-y-4">
                                        <div className="grid gap-3 text-sm">
                                            <a
                                                href={`https://maps.google.com/?q=${encodeURIComponent(`${inst.customerDetails?.address || ""}${inst.customerDetails?.pincode ? ` ${inst.customerDetails.pincode}` : ""}`)}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="flex items-start rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300 hover:bg-black/30"
                                            >
                                                <MapPin className="h-4 w-4 mr-2 mt-0.5 text-blue-400 shrink-0"/>
                                                <span className="underline decoration-dotted">{inst.customerDetails?.address}{inst.customerDetails?.pincode ? ` - ${inst.customerDetails.pincode}` : ""}</span>
                                            </a>
                                            <div className="flex items-center rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                                <Phone className="h-4 w-4 mr-2 text-green-400 shrink-0"/>
                                                <a href={`tel:${inst.customerDetails?.phone}`} className="underline decoration-dotted">{inst.customerDetails?.phone}</a>
                                            </div>
                                            {inst.assignedEngineers?.length > 1 && (
                                                <div className="flex items-center rounded-xl bg-black/20 border border-white/5 px-3 py-2 text-gray-300">
                                                    <Users className="h-4 w-4 mr-2 text-cyan-400 shrink-0"/>
                                                    <span>With: {inst.assignedEngineers.filter((e: any) => e.engineerId !== user?.id).map((e: any) => e.engineerName).join(", ")}</span>
                                                </div>
                                            )}
                                        </div>

                                        {inst.status !== 'completed' && inst.status !== 'cancelled' && (
                                            <div className="grid grid-cols-2 gap-2 pt-1">
                                                {inst.status === 'assigned' && (
                                                    <Button className="w-full rounded-xl bg-cyan-500 text-black hover:bg-cyan-400 font-medium col-span-2" onClick={() => startInstallationWork(inst._id)}>
                                                        <Play className="mr-2 h-4 w-4"/> Start Work
                                                    </Button>
                                                )}
                                                {inst.status === 'in_progress' && (
                                                    <>
                                                        <Button variant="outline" className="rounded-xl border-amber-500/40 text-amber-300 bg-transparent hover:bg-amber-500/10" onClick={() => setBillModal(inst)}>
                                                            <Upload className="mr-2 h-4 w-4"/> Bill &amp; Items
                                                        </Button>
                                                        <Button variant="outline" className="rounded-xl border-green-500/40 text-green-300 bg-transparent hover:bg-green-500/10" onClick={() => setPaymentModal(inst)}>
                                                            Record Payment
                                                        </Button>
                                                        <Button
                                                            className="rounded-xl bg-emerald-500 text-black hover:bg-emerald-400 font-medium col-span-2"
                                                            disabled={completingId === inst._id}
                                                            onClick={() => completeInstallation(inst)}
                                                        >
                                                            <CheckCircle className="mr-2 h-4 w-4"/> Complete
                                                        </Button>
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            ))
                        )}
                    </div>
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

            {checkInModal && (
                <OnSiteCheckInModal
                    request={checkInModal}
                    onClose={() => setCheckInModal(null)}
                    onSubmit={() => { setCheckInModal(null); fetchRequests(); }}
                />
            )}

            {closureModal && (
                <CloseOnSiteRequestModal
                    request={closureModal}
                    onClose={() => setClosureModal(null)}
                    onSubmit={() => { setClosureModal(null); fetchRequests(); }}
                />
            )}

            {escalateModal && (
                <EscalateOnSiteModal
                    request={escalateModal}
                    onClose={() => setEscalateModal(null)}
                    onSubmit={() => { setEscalateModal(null); fetchRequests(); }}
                />
            )}

            {showCreateModal && (
                <CreateOnSiteRequestModal
                    onClose={() => setShowCreateModal(false)}
                    onSubmit={() => { setShowCreateModal(false); fetchRequests(); }}
                />
            )}

            {billModal && (
                <InstallationBillUploadModal
                    installation={billModal}
                    onClose={() => setBillModal(null)}
                    onSubmit={() => { setBillModal(null); fetchInstallations(); }}
                />
            )}

            {paymentModal && (
                <InstallationPaymentModal
                    installation={paymentModal}
                    onClose={() => setPaymentModal(null)}
                    onSubmit={() => { setPaymentModal(null); fetchInstallations(); }}
                />
            )}
        </div>
    );
}
