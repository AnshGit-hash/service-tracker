"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Search, FileText, PackageCheck, Wrench, Truck, CircleCheck, CircleX, Loader2, ServerCrash } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

// --- Interfaces ---
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";

interface ServicedProduct {
    productName: string;
    modelNo: string;
}

interface ServiceRequest {
    id: string;
    rmaCode: string;
    status: ServiceStatus;
    servicedProducts: ServicedProduct[];
    createdAt: string;
    firmInfo: {
        name: string;
        address: string;
        phone: string;
    };
}

// --- Status Tracker Configuration ---
const statusSteps: { status: ServiceStatus; label: string; icon: React.ElementType }[] = [
    { status: 'in_for_service', label: 'Request Received', icon: FileText },
    { status: 'gone_for_service', label: 'Sent to Service Center', icon: Truck },
    { status: 'in_house_repair', label: 'Under Repair', icon: Wrench },
    { status: 'back_from_service', label: 'Ready for Collection', icon: PackageCheck },
    { status: 'closed', label: 'Delivered', icon: CircleCheck },
];

const terminalFailureStatus = { status: 'rejected_for_service', label: 'Request Rejected', icon: CircleX };
const terminalSuccessStatus = { status: 'same_day_replacement', label: 'Replacement Issued', icon: CircleCheck };

// --- Status Tracker Component ---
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

// --- Main Page Component ---
export default function TrackRequestPage() {
    const { toast } = useToast();
    const [rmaCode, setRmaCode] = useState("");
    const [serviceRequest, setServiceRequest] = useState<ServiceRequest | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [searched, setSearched] = useState(false);

    const handleSearch = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!rmaCode.trim()) {
            toast({ title: "Error", description: "Please enter an RMA code.", variant: "destructive" });
            return;
        }
        setLoading(true);
        setError(null);
        setServiceRequest(null);
        setSearched(true);

        try {
            const response = await fetch(`/api/public/service-requests/${rmaCode.trim()}`);
            const data = await response.json();
            if (response.ok) {
                setServiceRequest(data);
            } else {
                throw new Error(data.error || "Failed to find the service request.");
            }
        } catch (err: any) {
            setError(err.message);
            toast({ title: "Search Failed", description: err.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-gray-900 text-white flex flex-col items-center justify-center p-4">
            <div className="w-full max-w-2xl text-center">
                <h1 className="text-4xl font-bold text-white mb-2">Track Your Service Request</h1>
                <p className="text-gray-400 mb-8">Enter your RMA code below to see the current status of your item.</p>

                <form onSubmit={handleSearch} className="flex gap-2 mb-8">
                    <Input
                        type="text"
                        value={rmaCode}
                        onChange={(e) => setRmaCode(e.target.value)}
                        placeholder="e.g., 2025-ABC123"
                        className="flex-grow bg-gray-800 border-gray-600 text-white h-12 text-lg"
                    />
                    <Button type="submit" size="lg" className="h-12 bg-red-600 hover:bg-red-700" disabled={loading}>
                        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />}
                    </Button>
                </form>

                <div className="min-h-[300px]">
                    {loading && (
                        <div className="flex flex-col items-center justify-center h-full text-gray-400">
                            <Loader2 className="h-8 w-8 animate-spin mb-4" />
                            <p>Searching for your request...</p>
                        </div>
                    )}

                    {error && (
                        <div className="flex flex-col items-center justify-center h-full text-red-400">
                            <ServerCrash className="h-8 w-8 mb-4" />
                            <p className="font-semibold">{error}</p>
                            <p className="text-sm text-gray-500">Please check the RMA code and try again.</p>
                        </div>
                    )}

                    {!loading && !error && serviceRequest && (
                        <Card className="bg-gray-800 border-gray-700 text-left">
                            <CardHeader>
                                <div className="flex justify-between items-start">
                                    <div>
                                        <CardTitle className="text-white">RMA: {serviceRequest.rmaCode}</CardTitle>
                                        <CardDescription className="text-gray-400">
                                            Product: {serviceRequest.servicedProducts[0]?.productName} {serviceRequest.servicedProducts.length > 1 ? `(+${serviceRequest.servicedProducts.length - 1} more)` : ''}
                                        </CardDescription>
                                        <CardDescription className="text-xs text-gray-500 mt-1">
                                            Service Center: {serviceRequest.firmInfo?.name}
                                        </CardDescription>
                                    </div>
                                    <p className="text-xs text-gray-500">Requested on: {new Date(serviceRequest.createdAt).toLocaleDateString()}</p>
                                </div>
                            </CardHeader>
                            <CardContent>
                                <StatusTracker currentStatus={serviceRequest.status} />
                            </CardContent>
                        </Card>
                    )}

                    {!loading && !error && !serviceRequest && searched && (
                        <div className="flex flex-col items-center justify-center h-full text-gray-400">
                            <FileText className="h-8 w-8 mb-4" />
                            <p>No request found for this RMA code.</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}