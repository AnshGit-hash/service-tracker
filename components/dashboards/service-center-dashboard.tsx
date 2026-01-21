"use client"

import { useState, useEffect, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAuth } from "@/components/auth-provider"
import { LogOut, Search, CheckCircle, Wrench, Settings, RefreshCw } from "lucide-react" // Added RefreshCw
import { useToast } from "@/hooks/use-toast"
import { ServiceCenterStatusModal } from "@/components/modals/service-center-status-modal"
import { Badge } from "@/components/ui/badge"
import { ProfileSettingsModal } from "@/components/modals/profile-settings-modal"

// Interface for the data displayed on the dashboard
interface ServiceItem {
    serialNumber: string;
    problemDescription: string;
    status: string;
    acceptedByServiceCenterId?: string;
}
interface AcceptedRequest {
    id: string;
    rmaCode: string;
    servicedProducts: {
        productName: string;
        model: string;
        items: ServiceItem[];
    }[];
    serviceCenterStatusUpdates: any[];
}

interface FoundRequest extends AcceptedRequest {
    item: ServiceItem | null;
}

export function ServiceCenterDashboard() {
    const { user, logout } = useAuth()
    const { toast } = useToast()
    const [activeTab, setActiveTab] = useState("accept")
    const [serialNumber, setSerialNumber] = useState("")
    const [foundRequest, setFoundRequest] = useState<FoundRequest | null>(null)
    const [acceptedRequests, setAcceptedRequests] = useState<AcceptedRequest[]>([])
    const [loading, setLoading] = useState(false)
    const [updatingItem, setUpdatingItem] = useState<{ serviceId: string, item: ServiceItem } | null>(null);
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

    // Refresh State
    const [refreshKey, setRefreshKey] = useState(0);
    const [isRefreshing, setIsRefreshing] = useState(false);

    const handleRefresh = () => {
        setIsRefreshing(true);
        setRefreshKey(prev => prev + 1);
        setTimeout(() => setIsRefreshing(false), 800);
    }

    const fetchAcceptedRequests = useCallback(async () => {
        setLoading(true);
        try {
            const response = await fetch('/api/service-center/requests');
            if (response.ok) {
                setAcceptedRequests(await response.json());
            } else {
                toast({ title: "Error", description: "Could not fetch accepted requests.", variant: "destructive" });
            }
        } catch (error) {
            console.error(error);
            toast({ title: "Error", description: "An error occurred while fetching data.", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => {
        if (activeTab === 'accepted') {
            fetchAcceptedRequests();
        }
    }, [activeTab, fetchAcceptedRequests, refreshKey]); // Added refreshKey dependency


    const handleSearch = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!serialNumber.trim()) {
            toast({ title: "Error", description: "Please enter a serial number.", variant: "destructive" })
            return
        }
        setLoading(true)
        setFoundRequest(null)

        try {
            const response = await fetch(`/api/service-center/find-by-serial?serialNumber=${serialNumber.trim()}`)
            const data = await response.json()
            if (response.ok) {
                setFoundRequest(data)
            } else {
                throw new Error(data.error || "Failed to find service request.")
            }
        } catch (err: any) {
            toast({ title: "Search Failed", description: err.message, variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    const handleAccept = async () => {
        if (!foundRequest || !foundRequest.item) return;

        setLoading(true);
        try {
            const response = await fetch(`/api/service-center/requests/${foundRequest.id}/items/${foundRequest.item.serialNumber}/accept`, {
                method: "PUT",
            });
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to accept the product.");
            }

            toast({ title: "Success", description: "Product accepted for service." });
            setFoundRequest(null);
            setSerialNumber("");
            await fetchAcceptedRequests();
            setActiveTab("accepted");

        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="min-h-screen bg-gray-900 text-white">
            <header className="bg-gray-800 shadow-sm border-b border-gray-700">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex justify-between items-center py-4">
                        <div>
                            <h1 className="text-2xl font-bold text-white">Service Center Dashboard</h1>
                            <p className="text-sm text-gray-300">Welcome, {user?.name}</p>
                        </div>
                        <div className="flex gap-2 items-center">
                            {/* REFRESH BUTTON */}
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={handleRefresh}
                                className="border-gray-600 text-gray-300 hover:text-white hover:bg-gray-700"
                                disabled={isRefreshing}
                            >
                                <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
                                Refresh
                            </Button>

                            <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
                        </div>
                    </div>
                </div>
            </header>

            <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
                    <TabsList className="bg-gray-800 border-gray-700">
                        <TabsTrigger value="accept" className="data-[state=active]:bg-red-600">Accept Product</TabsTrigger>
                        <TabsTrigger value="accepted" className="data-[state=active]:bg-red-600">Accepted Products</TabsTrigger>
                    </TabsList>

                    <TabsContent value="accept">
                        <Card className="bg-gray-800 border-gray-700 max-w-2xl mx-auto">
                            <CardHeader>
                                <CardTitle>Find and Accept a Product</CardTitle>
                                <CardDescription>Enter the product's serial number to find the service request.</CardDescription>
                            </CardHeader>
                            <CardContent>
                                <form onSubmit={handleSearch} className="flex gap-2">
                                    <Input
                                        placeholder="Enter Serial Number"
                                        value={serialNumber}
                                        onChange={(e) => setSerialNumber(e.target.value)}
                                        className="bg-gray-700 border-gray-600"
                                    />
                                    <Button type="submit" className="bg-red-600 hover:bg-red-700" disabled={loading}>
                                        {loading ? "Searching..." : <Search className="h-4 w-4" />}
                                    </Button>
                                </form>
                            </CardContent>
                        </Card>

                        {foundRequest && (
                            <Card className="mt-6 bg-gray-800 border-gray-700 max-w-2xl mx-auto">
                                <CardHeader>
                                    <CardTitle>Service Request Found: {foundRequest.rmaCode}</CardTitle>
                                    <CardDescription>
                                        Product: {foundRequest.servicedProducts.map(p => p.productName).join(', ')}
                                    </CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <div className="space-y-2 mb-4">
                                        <p><strong>Serial Number:</strong> {foundRequest.item?.serialNumber}</p>
                                        <p><strong>Problem:</strong> {foundRequest.item?.problemDescription}</p>
                                    </div>
                                    {foundRequest.item?.acceptedByServiceCenterId ? (
                                        <Badge variant="default" className="bg-yellow-600">Already Accepted</Badge>
                                    ) : (
                                        <Button className="bg-green-600 hover:bg-green-700" onClick={handleAccept} disabled={loading}>
                                            <CheckCircle className="h-4 w-4 mr-2" />
                                            Accept This Product
                                        </Button>
                                    )}
                                </CardContent>
                            </Card>
                        )}
                    </TabsContent>

                    <TabsContent value="accepted">
                        <Card className="bg-gray-800 border-gray-700">
                            <CardHeader>
                                <CardTitle>Accepted Products</CardTitle>
                                <CardDescription>Products currently assigned to you for service.</CardDescription>
                            </CardHeader>
                            <CardContent>
                                <Table>
                                    <TableHeader>
                                        <TableRow className="hover:bg-gray-700/50 border-gray-700">
                                            <TableHead className="text-white">RMA Code</TableHead>
                                            <TableHead className="text-white">Product</TableHead>
                                            <TableHead className="text-white">Serial Number</TableHead>
                                            <TableHead className="text-white">Last Status</TableHead>
                                            <TableHead className="text-right text-white">Actions</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {acceptedRequests.map(req => req.servicedProducts.flatMap(p => p.items.map(item => (
                                            <TableRow key={`${req.id}-${item.serialNumber}`} className="hover:bg-gray-700/50 border-gray-700">
                                                <TableCell>{req.rmaCode}</TableCell>
                                                <TableCell>{p.productName} - {p.model}</TableCell>
                                                <TableCell>{item.serialNumber}</TableCell>
                                                <TableCell>
                                                    <Badge>
                                                        {req.serviceCenterStatusUpdates?.slice(-1)[0]?.status.replace(/_/g, ' ') || 'Accepted'}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-right">
                                                    <Button variant="outline" size="sm" onClick={() => setUpdatingItem({ serviceId: req.id, item })}>
                                                        <Wrench className="h-4 w-4 mr-2" />
                                                        Update Status
                                                    </Button>
                                                </TableCell>
                                            </TableRow>
                                        ))))}
                                    </TableBody>
                                </Table>
                            </CardContent>
                        </Card>
                    </TabsContent>
                </Tabs>
            </main>

            {updatingItem && (
                <ServiceCenterStatusModal
                    serviceId={updatingItem.serviceId}
                    item={updatingItem.item}
                    onClose={() => setUpdatingItem(null)}
                    onSubmit={() => {
                        setUpdatingItem(null);
                        fetchAcceptedRequests();
                    }}
                />
            )}

            {isProfileModalOpen && (
                <ProfileSettingsModal
                    user={user}
                    onClose={() => setIsProfileModalOpen(false)}
                    onSuccess={() => {
                        setIsProfileModalOpen(false);
                        window.location.reload(); // Refresh header user info
                    }}
                />
            )}
        </div>
    )
}