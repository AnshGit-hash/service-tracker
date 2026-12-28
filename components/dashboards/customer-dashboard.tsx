"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { WarrantyCheckButton } from "@/components/brand-warranty/warranty-check-button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/components/auth-provider"
import { LogOut, Search, FileText, PackageCheck, Wrench, Truck, CircleCheck, CircleX, Plus, QrCode, Settings, Download } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { CreatePreServiceRequestModal } from "@/components/modals/create-pre-service-request-modal"
import { ProfileSettingsModal } from "@/components/modals/profile-settings-modal"

// --- Updated Interfaces ---
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";

interface ServicedItem {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    status: ServiceStatus;
}

interface ServicedProduct {
    productName: string;
    model: string;
    items: ServicedItem[];
}

interface ServiceRequest {
    id: string;
    rmaCode: string;
    status: ServiceStatus;
    servicedProducts: ServicedProduct[];
    createdAt: string;
    rmaSlipUrl?: string;
    finalChallanUrl?: string;
    firmInfo: {
        name: string;
        address: string;
        phone: string;
    };
}

const ITEM_STATUS_LABELS: Record<ServiceStatus, string> = {
    in_for_service: "In for Service",
    gone_for_service: "Sent to Service Center",
    in_house_repair: "Under Repair",
    back_from_service: "Ready for Collection",
    same_day_replacement: "Replacement Issued",
    rejected_for_service: "Request Rejected",
    closed: "Delivered",
};

const ITEM_STATUS_COLORS: Record<ServiceStatus, string> = {
    in_for_service: "bg-blue-900/40 text-blue-300 border-blue-700/50",
    gone_for_service: "bg-yellow-900/40 text-yellow-300 border-yellow-700/50",
    in_house_repair: "bg-purple-900/40 text-purple-300 border-purple-700/50",
    back_from_service: "bg-emerald-900/40 text-emerald-300 border-emerald-700/50",
    same_day_replacement: "bg-green-900/40 text-green-300 border-green-700/50",
    rejected_for_service: "bg-red-900/40 text-red-300 border-red-700/50",
    closed: "bg-gray-700/50 text-gray-300 border-gray-600/50",
};

interface PreServiceRequest {
    preRmaCode: string;
    createdAt: string;
    firmName: string;
    productCount: number;
    firstProduct: string;
}

// Status Tracker Configuration
const statusSteps: { status: ServiceStatus; label: string; icon: React.ElementType }[] = [
    { status: 'in_for_service', label: 'Request Received', icon: FileText },
    { status: 'gone_for_service', label: 'Sent to Service Center', icon: Truck },
    { status: 'in_house_repair', label: 'Under Repair', icon: Wrench },
    { status: 'back_from_service', label: 'Ready for Collection', icon: PackageCheck },
    { status: 'closed', label: 'Delivered', icon: CircleCheck },
];

const terminalFailureStatus = { status: 'rejected_for_service', label: 'Request Rejected', icon: CircleX };
const terminalSuccessStatus = { status: 'same_day_replacement', label: 'Replacement Issued', icon: CircleCheck };


export function CustomerDashboard() {
    const { user, logout } = useAuth()
    const { toast } = useToast()
    const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([])
    const [preRequests, setPreRequests] = useState<PreServiceRequest[]>([])
    const [filteredRequests, setFilteredRequests] = useState<ServiceRequest[]>([])
    const [searchTerm, setSearchTerm] = useState("")
    const [loading, setLoading] = useState(true)
    const [isPreRmaModalOpen, setIsPreRmaModalOpen] = useState(false)
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

    const fetchData = async () => {
        if (!user?.phone) return;
        setLoading(true);
        try {
            // Authenticated endpoint, scoped server-side to the signed-in customer's
            // own phone — unlike /api/public/service-requests (which matches any
            // phone in the query string with no session check), this also returns
            // rmaSlipUrl/finalChallanUrl, which the public lookup deliberately omits.
            const requestsRes = await fetch(`/api/customer/service-requests`);
            if (requestsRes.ok) {
                const data = await requestsRes.json();
                setServiceRequests(data);
            }

            // Fetch Pre-Service Requests (New)
            const preRequestsRes = await fetch('/api/customer/pre-service-requests');
            if (preRequestsRes.ok) {
                setPreRequests(await preRequestsRes.json());
            }

        } catch (error) {
            toast({ title: "Error", description: "An error occurred while fetching your data.", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, [user]);

    useEffect(() => {
        let filtered = serviceRequests;
        if (searchTerm) {
            const lowercasedFilter = searchTerm.toLowerCase();
            filtered = filtered.filter(req =>
                req.rmaCode?.toLowerCase().includes(lowercasedFilter) ||
                req.servicedProducts?.some(p =>
                    p.productName?.toLowerCase().includes(lowercasedFilter) ||
                    p.items?.some(item => item.serialNumber?.toLowerCase().includes(lowercasedFilter))
                )
            );
        }
        setFilteredRequests(filtered);
    }, [serviceRequests, searchTerm]);

    const StatusTracker = ({ currentStatus }: { currentStatus: ServiceStatus }) => {
        if (currentStatus === terminalFailureStatus.status) {
            const Icon = terminalFailureStatus.icon;
            return <div className="flex items-center p-4 bg-red-900/50 rounded-lg border border-red-500/50"><Icon className="h-6 w-6 text-red-400 mr-4" /><p className="font-semibold text-red-300">{terminalFailureStatus.label}</p></div>;
        }
        if (currentStatus === terminalSuccessStatus.status) {
            const Icon = terminalSuccessStatus.icon;
            return <div className="flex items-center p-4 bg-green-900/50 rounded-lg border border-green-500/50"><Icon className="h-6 w-6 text-green-400 mr-4" /><p className="font-semibold text-green-300">{terminalSuccessStatus.label}</p></div>;
        }

        const currentIndex = statusSteps.findIndex(step => step.status === currentStatus);

        return (
            <div className="flex items-center justify-between">
                {statusSteps.map((step, index) => {
                    const isActive = index <= currentIndex;
                    const isCurrent = index === currentIndex;
                    const Icon = step.icon;
                    return (
                        <div key={step.status} className="flex flex-col items-center text-center w-1/5">
                            <div className={`h-10 w-10 rounded-full flex items-center justify-center border-2 ${isActive ? 'bg-red-600 border-red-500' : 'bg-gray-700 border-gray-600'}`}>
                                <Icon className={`h-5 w-5 ${isActive ? 'text-white' : 'text-gray-400'}`} />
                            </div>
                            <p className={`mt-2 text-xs font-semibold ${isCurrent ? 'text-red-400' : isActive ? 'text-white' : 'text-gray-500'}`}>{step.label}</p>
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div className="min-h-screen bg-gray-900 text-white">
            <header className="bg-gray-800 shadow-sm border-b border-gray-700">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex flex-wrap justify-between items-center gap-3 py-4">
                        <div>
                            <h1 className="text-2xl font-bold text-white">My Service Dashboard</h1>
                            <p className="text-sm text-gray-300">Welcome, {user?.name}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-4">
                            <Button onClick={() => setIsPreRmaModalOpen(true)} className="bg-red-600 hover:bg-red-700 text-white">
                                <Plus className="h-4 w-4 mr-2" /> Start New Request
                            </Button>
                            <WarrantyCheckButton />
                            <Button onClick={() => setIsProfileModalOpen(true)} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Settings className="h-4 w-4 mr-2" />Settings</Button>
                            <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
                        </div>
                    </div>
                </div>
            </header>

            <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
                {/* Active Pre-Requests Section */}
                {preRequests.length > 0 && (
                    <section>
                        <h2 className="text-xl font-semibold mb-4 text-gray-300 flex items-center">
                            <QrCode className="mr-2 h-5 w-5 text-yellow-500" />
                            Pending Check-Ins (Pre-RMA)
                        </h2>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {preRequests.map(pre => (
                                <Card key={pre.preRmaCode} className="bg-gray-800 border-yellow-500/50 border shadow-lg relative overflow-hidden">
                                    <div className="absolute top-0 right-0 bg-yellow-500 text-black text-xs px-2 py-1 font-bold rounded-bl">EXPIRES IN 5 DAYS</div>
                                    <CardHeader className="pb-2">
                                        <CardTitle className="text-2xl font-mono text-yellow-400 tracking-wider">{pre.preRmaCode}</CardTitle>
                                        <CardDescription className="text-gray-400">Show this code at the center</CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        <p className="text-sm text-gray-300 mb-1"><strong>To:</strong> {pre.firmName}</p>
                                        <p className="text-sm text-gray-400"><strong>Items:</strong> {pre.productCount} ({pre.firstProduct}...) </p>
                                        <p className="text-xs text-gray-500 mt-2">Created: {new Date(pre.createdAt).toLocaleDateString()}</p>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    </section>
                )}

                {/* Main Service Requests Section */}
                <section>
                    <div className="flex justify-between items-center mb-4">
                        <h2 className="text-xl font-semibold text-gray-300">Active Service Requests</h2>
                        <div className="relative w-64">
                            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                            <Input placeholder="Search RMA, product or serial no..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white h-9" />
                        </div>
                    </div>
                
                    {loading ? (
                        <div className="text-center text-gray-400 py-12">Loading requests...</div>
                    ) : (
                        <div className="space-y-6">
                            {filteredRequests.length > 0 ? filteredRequests.map(req => (
                                <Card key={req.id} className="bg-gray-800 border-gray-700">
                                    <CardHeader>
                                        <div className="flex justify-between items-start flex-wrap gap-3">
                                            <div>
                                                <CardTitle className="text-white">RMA: {req.rmaCode}</CardTitle>
                                                <CardDescription className="text-gray-400">
                                                    Product: {req.servicedProducts[0]?.productName} {req.servicedProducts.length > 1 ? `(+${req.servicedProducts.length - 1} more)` : ''}
                                                </CardDescription>
                                                <CardDescription className="text-xs text-gray-500 mt-1">
                                                    Service Center: {req.firmInfo?.name}
                                                </CardDescription>
                                            </div>
                                            <div className="flex flex-col items-end gap-2">
                                                <p className="text-xs text-gray-500">Requested on: {new Date(req.createdAt).toLocaleDateString()}</p>
                                                <div className="flex gap-2">
                                                    {req.rmaSlipUrl && (
                                                        <Button asChild size="sm" variant="outline" className="h-7 text-xs border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                                                            <a href={req.rmaSlipUrl} target="_blank" rel="noopener noreferrer"><FileText className="h-3.5 w-3.5 mr-1.5" />RMA Slip</a>
                                                        </Button>
                                                    )}
                                                    {req.finalChallanUrl && (
                                                        <Button asChild size="sm" variant="outline" className="h-7 text-xs border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                                                            <a href={req.finalChallanUrl} target="_blank" rel="noopener noreferrer"><Download className="h-3.5 w-3.5 mr-1.5" />Delivery Challan</a>
                                                        </Button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="space-y-5">
                                        <StatusTracker currentStatus={req.status} />

                                        <div className="space-y-3">
                                            {req.servicedProducts.map((product, pIdx) => (
                                                <div key={pIdx} className="rounded-lg border border-gray-700 bg-gray-900/40 p-3">
                                                    <p className="text-sm font-medium text-gray-200 mb-2">{product.productName}{product.model ? ` · ${product.model}` : ''}</p>
                                                    <div className="space-y-1.5">
                                                        {product.items?.map((item, iIdx) => (
                                                            <div key={iIdx} className="flex items-center justify-between gap-3 text-xs">
                                                                <div className="min-w-0">
                                                                    <span className="font-mono text-gray-300">{item.serialNumber || '—'}</span>
                                                                    {item.problemDescription && <span className="text-gray-500 ml-2">{item.problemDescription}</span>}
                                                                </div>
                                                                <span className={`shrink-0 rounded-full border px-2 py-0.5 font-medium ${ITEM_STATUS_COLORS[item.status] ?? 'bg-gray-700/50 text-gray-300 border-gray-600/50'}`}>
                                                                    {ITEM_STATUS_LABELS[item.status] ?? item.status}
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </CardContent>
                                </Card>
                            )) : (
                                <div className="text-center py-12 border border-dashed border-gray-700 rounded-lg">
                                    <FileText className="mx-auto h-12 w-12 text-gray-600" />
                                    <h3 className="mt-2 text-lg font-medium text-white">No Active Requests</h3>
                                    <p className="mt-1 text-sm text-gray-400">You do not have any ongoing service requests.</p>
                                </div>
                            )}
                        </div>
                    )}
                </section>
            </main>

            {isPreRmaModalOpen && (
                <CreatePreServiceRequestModal 
                    onClose={() => setIsPreRmaModalOpen(false)} 
                    onSuccess={() => {
                        setIsPreRmaModalOpen(false);
                        fetchData(); // Refresh list
                    }} 
                />
            )}

            {isProfileModalOpen && (
                <ProfileSettingsModal 
                    user={user} 
                    onClose={() => setIsProfileModalOpen(false)}
                    onSuccess={() => {
                        setIsProfileModalOpen(false);
                        window.location.reload(); 
                    }}
                />
            )}
        </div>
    )
}