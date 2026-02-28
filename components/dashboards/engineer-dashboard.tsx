"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { LogOut, MapPin, Phone, Clock, Play, Pause, CheckCircle, RefreshCw, Box, Wrench } from "lucide-react"
import { EngineerStatusModal } from "@/components/modals/engineer-status-modal"
import { CloseOnSiteRequestModal } from "../modals/cloase-on-site-request-modal"

export function EngineerDashboard() {
    const { user, logout } = useAuth();
    const { toast } = useToast();
    const [requests, setRequests] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    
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

    return (
        <div className="min-h-screen bg-gray-950 text-white pb-20">
            {/* Mobile Header */}
            <header className="bg-gray-900 border-b border-gray-800 p-4 sticky top-0 z-10">
                <div className="flex justify-between items-center">
                    <div>
                        <h1 className="text-lg font-bold">My Visits</h1>
                        <p className="text-xs text-gray-400">Welcome, {user?.name}</p>
                    </div>
                    <div className="flex gap-2">
                        <Button size="icon" variant="outline" className="h-8 w-8 border-gray-700 bg-transparent" onClick={fetchRequests}>
                            <RefreshCw className="h-4 w-4 text-white" />
                        </Button>
                        <Button size="icon" variant="outline" className="h-8 w-8 border-gray-700 bg-transparent" onClick={logout}>
                            <LogOut className="h-4 w-4 text-red-400" />
                        </Button>
                    </div>
                </div>
            </header>

            <main className="p-4 space-y-4">
                {loading ? (
                    <div className="text-center text-gray-500 mt-10">Loading tasks...</div>
                ) : requests.length === 0 ? (
                    <div className="text-center p-8 border border-dashed border-gray-800 rounded-lg text-gray-500 mt-4">
                        <Box className="mx-auto h-12 w-12 opacity-50 mb-2"/>
                        <p>No active assignments.</p>
                    </div>
                ) : (
                    requests.map((req) => (
                        <Card key={req._id} className="bg-gray-900 border-gray-800">
                            <CardHeader className="pb-2">
                                <div className="flex justify-between items-start">
                                    <div>
                                        <CardTitle className="text-md text-white">{req.customerDetails.name}</CardTitle>
                                        <CardDescription className="text-xs text-gray-400">{req.ticketId}</CardDescription>
                                    </div>
                                    <Badge className={`${statusColors[req.status] || "bg-gray-600"} text-[10px]`}>
                                        {formatStatus(req.status)}
                                    </Badge>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                {/* Details Block */}
                                <div className="space-y-2 text-sm">
                                    <div className="flex items-start text-gray-300">
                                        <MapPin className="h-4 w-4 mr-2 mt-0.5 text-blue-400 shrink-0"/>
                                        <span>{req.customerDetails.address}</span>
                                    </div>
                                    <div className="flex items-center text-gray-300">
                                        <Phone className="h-4 w-4 mr-2 text-green-400 shrink-0"/>
                                        <a href={`tel:${req.customerDetails.phone}`} className="underline decoration-dotted">
                                            {req.customerDetails.phone}
                                        </a>
                                    </div>
                                    <div className="bg-gray-800 p-2 rounded text-xs text-gray-300 mt-2">
                                        <span className="font-bold text-gray-400">Issue:</span> {req.productDetails.problemDescription}
                                        <br/>
                                        <span className="font-bold text-gray-400">Product:</span> {req.productDetails.name}
                                    </div>
                                </div>

                                {/* Action Buttons Logic */}
                                {req.status !== 'closed' && (
                                    <div className="grid grid-cols-2 gap-2 pt-2">
                                        {req.status === 'assigned' && (
                                            <Button className="w-full bg-yellow-600 hover:bg-yellow-700" onClick={() => setStatusModal({ req, status: 'engineer_en_route' })}>
                                                <Play className="mr-2 h-4 w-4"/> Start Travel
                                            </Button>
                                        )}
                                        {req.status === 'engineer_en_route' && (
                                            <Button className="w-full bg-purple-600 hover:bg-purple-700" onClick={() => setStatusModal({ req, status: 'work_in_progress' })}>
                                                <Wrench className="mr-2 h-4 w-4"/> Start Work
                                            </Button>
                                        )}
                                        {req.status === 'work_in_progress' && (
                                            <>
                                                <Button variant="outline" className="border-orange-600 text-orange-500 bg-transparent" onClick={() => setStatusModal({ req, status: 'on_hold' })}>
                                                    <Pause className="mr-2 h-4 w-4"/> Hold
                                                </Button>
                                                <Button className="bg-green-600 hover:bg-green-700" onClick={() => setClosureModal(req)}>
                                                    <CheckCircle className="mr-2 h-4 w-4"/> Finish
                                                </Button>
                                            </>
                                        )}
                                        {req.status === 'on_hold' && (
                                            <Button className="col-span-2 bg-purple-600 hover:bg-purple-700" onClick={() => setStatusModal({ req, status: 'work_in_progress' })}>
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