"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Users, Package, Building2, Edit, Search, Eye, FileText, Printer, Download, Wrench, Truck, CircleCheck, CircleX, PackageCheck } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { CreateEmployeeModal } from "@/components/modals/create-employee-modal"
import { CreateProductModal } from "@/components/modals/create-product-modal"
import { CreateCompanyModal } from "@/components/modals/create-company-modal"
import { CreateServiceRequestModal } from "@/components/modals/create-service-request-modal"
import { EditEmployeeModal } from "@/components/modals/edit-employee-modal"
import { EditProductModal } from "@/components/modals/edit-product-modal"
import { EditCompanyModal } from "@/components/modals/edit-company-modal"
import { EditServiceRequestModal } from "@/components/modals/edit-service-request-modal"
import { ServiceDetailsModal } from "@/components/modals/service-details-modal"
import { Badge } from "@/components/ui/badge"
import * as XLSX from "xlsx";
import jsPDF from "jspdf"
import autoTable from 'jspdf-autotable'
import JsBarcode from 'jsbarcode'

// Interfaces
interface Employee { id: string; name: string; email: string; phone: string; role: string; status: "active" | "inactive"; createdAt: string; }
interface Product { id: string; name: string; model: string; companyId: string; companyName: string; category: string; warranty: number; }
interface Company { id: string; name: string; address: string; contact: string; email: string; website?: string; }
interface FirmDetails { name: string; address: string; email: string; type: string; phone: string; }
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";
interface StatusUpdate { id: string; status: string; updatedAt: string; updatedBy: string; details: Record<string, any>; editedAt?: string; editedBy?: string; }
interface ServicedProduct { productId: string; productName: string; model: string; companyId: string; companyName: string; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean; }
interface ServiceRequest { id: string; rmaCode: string; requesterType: 'customer' | 'dealer'; requesterInfo: { name?: string; phone?: string; address?: string; dealerId?: string; email?: string; }; servicedProducts: ServicedProduct[]; problemDescription: string; firmBilledWith: string; status: ServiceStatus; statusUpdates: StatusUpdate[]; billImage?: string | null; billReferenceNo?: string | null; createdAt: string; updatedAt: string; createdBy: string; }
const statusLabels: Record<ServiceStatus, string> = { in_for_service: "In for Service", gone_for_service: "Gone for Service", in_house_repair: "In House Repair", same_day_replacement: "Same Day Replacement", back_from_service: "Back from Service", rejected_for_service: "Rejected for Service", closed: "Closed", };
const statusColors: Record<ServiceStatus, string> = { in_for_service: "bg-blue-600", gone_for_service: "bg-yellow-600", in_house_repair: "bg-purple-600", same_day_replacement: "bg-green-600", back_from_service: "bg-emerald-600", rejected_for_service: "bg-red-600", closed: "bg-gray-500", };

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


export function DealerDashboard() {
    const { user, logout } = useAuth()
    const { toast } = useToast()
    const [firmDetails, setFirmDetails] = useState<FirmDetails | null>(null);
    const [employees, setEmployees] = useState<Employee[]>([])
    const [products, setProducts] = useState<Product[]>([])
    const [companies, setCompanies] = useState<Company[]>([])

    // State for all service requests managed by the firm
    const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
    const [filteredRequests, setFilteredRequests] = useState<ServiceRequest[]>([]);
    const [searchTerm, setSearchTerm] = useState("");
    const [statusFilter, setStatusFilter] = useState<string>("all");

    // State for service requests created BY the logged-in dealer
    const [myServiceRequests, setMyServiceRequests] = useState<ServiceRequest[]>([]);
    const [filteredMyRequests, setFilteredMyRequests] = useState<ServiceRequest[]>([]);
    const [mySearchTerm, setMySearchTerm] = useState("");
    const [loadingMyRequests, setLoadingMyRequests] = useState(true);


    const [showCreateEmployee, setShowCreateEmployee] = useState(false)
    const [showCreateProduct, setShowCreateProduct] = useState(false)
    const [showCreateCompany, setShowCreateCompany] = useState(false)
    const [showCreateRequest, setShowCreateRequest] = useState(false);
    const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);
    const [editingCompany, setEditingCompany] = useState<Company | null>(null);
    const [editingService, setEditingService] = useState<ServiceRequest | null>(null);
    const [viewingService, setViewingService] = useState<ServiceRequest | null>(null);

    // Unified data refresh function
    const dataRefresh = () => {
        fetchEmployees();
        fetchProducts();
        fetchCompanies();
        fetchServiceRequests();
        fetchMyServiceRequests();
    };

    useEffect(() => {
        if (user?.firmId) {
            dataRefresh();
            fetchFirmDetails();
        }
    }, [user]);

    // Effect for filtering the main list of all service requests
    useEffect(() => {
        let filtered = serviceRequests;
        if (searchTerm) {
            const lowercasedFilter = searchTerm.toLowerCase();
            filtered = filtered.filter(request =>
                request.rmaCode.toLowerCase().includes(lowercasedFilter) ||
                (request.requesterInfo.name && request.requesterInfo.name.toLowerCase().includes(lowercasedFilter))
            );
        }
        if (statusFilter !== "all") {
            filtered = filtered.filter((request) => request.status === statusFilter);
        }
        setFilteredRequests(filtered);
    }, [serviceRequests, searchTerm, statusFilter]);

    // Effect for filtering the dealer's own requests
    useEffect(() => {
        let filtered = myServiceRequests;
        if (mySearchTerm) {
            const lowercasedFilter = mySearchTerm.toLowerCase();
            filtered = filtered.filter(req =>
                req.rmaCode?.toLowerCase().includes(lowercasedFilter) ||
                req.servicedProducts?.some(p => p.productName?.toLowerCase().includes(lowercasedFilter))
            );
        }
        setFilteredMyRequests(filtered);
    }, [myServiceRequests, mySearchTerm]);


    const fetchEmployees = async () => { try { const res = await fetch(`/api/firm-admin/employees`); if (res.ok) setEmployees(await res.json()) } catch (e) { console.error(e) } }
    const fetchProducts = async () => { try { const res = await fetch(`/api/firm-admin/products`); if (res.ok) setProducts(await res.json()) } catch (e) { console.error(e) } }
    const fetchCompanies = async () => { try { const res = await fetch(`/api/firm-admin/companies`); if (res.ok) setCompanies(await res.json()) } catch (e) { console.error(e) } }

    // Fetches ALL requests for the firm (for the "Manage Requests" tab)
    const fetchServiceRequests = async () => { try { const res = await fetch(`/api/employee/service-requests`); if (res.ok) setServiceRequests(await res.json()) } catch (e) { console.error(e) } };

    // CORRECTED: Fetches only requests for the logged-in dealer using their phone number
    const fetchMyServiceRequests = async () => {
        if (!user?.phone) {
            setLoadingMyRequests(false);
            return;
        }
        setLoadingMyRequests(true);
        try {
            const response = await fetch(`/api/public/service-requests?phone=${user.phone}`);
            if (response.ok) {
                const data = await response.json();
                setMyServiceRequests(data);
                if (data.length === 0) {
                    toast({ title: "No requests found", description: "We couldn't find any service requests for your phone number." });
                }
            } else {
                throw new Error("Failed to fetch your service requests.");
            }
        } catch (error) {
            toast({ title: "Error", description: "An error occurred while fetching your requests.", variant: "destructive" });
            setMyServiceRequests([]);
        } finally {
            setLoadingMyRequests(false);
        }
    };

    const fetchFirmDetails = async () => {
        if (!user?.firmId) return;
        try {
            const res = await fetch(`/api/firms/${user.firmId}`);
            if (res.ok) setFirmDetails(await res.json());
        } catch (e) { console.error("Failed to fetch firm details", e); }
    };

    const handleExportXlsx = () => {
        const dataToExport = filteredRequests.length > 0 ? filteredRequests : serviceRequests;
        const headers = [
            "RMA Code", "Status", "Requester Type", "Requester Name", "Requester Phone", "Requester Email", "Requester Address",
            "Products", "Problem Description", "Created Date", "Created By", "Last Updated", "Bill Reference No.", "Bill Image URL"
        ];

        const rows = dataToExport.map(req => {
            const productsSummary = req.servicedProducts.map(p =>
                `Product: ${p.productName} | Model: ${p.model} | Qty: ${p.quantity} | SNs: [${p.serialNumbers.join(', ')}]`
            ).join('\n');

            return {
                "RMA Code": req.rmaCode,
                "Status": req.status,
                "Requester Type": req.requesterType,
                "Requester Name": req.requesterInfo.name || 'N/A',
                "Requester Phone": req.requesterInfo.phone || 'N/A',
                "Requester Email": req.requesterInfo.email || 'N/A',
                "Requester Address": req.requesterInfo.address || 'N/A',
                "Products": productsSummary,
                "Problem Description": req.problemDescription,
                "Created Date": new Date(req.createdAt).toLocaleString(),
                "Created By": req.createdBy,
                "Last Updated": new Date(req.updatedAt).toLocaleString(),
                "Bill Reference No.": req.billReferenceNo || 'N/A',
                "Bill Image URL": req.billImage || 'N/A',
            };
        });

        const workbook = XLSX.utils.book_new();
        const worksheet = XLSX.utils.json_to_sheet(rows, { header: headers });

        const colWidths = [
            { wch: 15 }, { wch: 20 }, { wch: 15 }, { wch: 25 }, { wch: 15 }, { wch: 30 }, { wch: 40 },
            { wch: 60 }, { wch: 60 }, { wch: 20 }, { wch: 20 }, { wch: 20 },
            { wch: 20 }, { wch: 50 }
        ];
        worksheet['!cols'] = colWidths;

        XLSX.utils.book_append_sheet(workbook, worksheet, "Service Requests");
        XLSX.writeFile(workbook, `service_requests_export.xlsx`);
    };

    const generateRMASlipPDF = (request: ServiceRequest) => {
        if (!firmDetails) {
            alert("Firm details not loaded yet. Please try again in a moment.");
            return;
        }
        const doc = new jsPDF();
        const pageWidth = doc.internal.pageSize.getWidth();

        doc.setFontSize(10);
        doc.setFont('helvetica', 'bold');
        doc.text("Please return to:", 14, 15);
        doc.setFont('helvetica', 'normal');
        doc.text(firmDetails.name, 14, 20);
        doc.text(firmDetails.address, 14, 25);
        doc.text(`Email: ${firmDetails.email}`, 14, 30);
        doc.text(`Phone: ${firmDetails.phone}`, 14, 35);

        const canvas = document.createElement('canvas');
        JsBarcode(canvas, request.rmaCode, { height: 40, displayValue: false });
        const barcodeDataUrl = canvas.toDataURL('image/png');
        doc.addImage(barcodeDataUrl, 'PNG', pageWidth - 64, 15, 50, 20);
        doc.setFontSize(10);
        doc.text(`RMA#: ${request.rmaCode}`, pageWidth - 14, 40, { align: 'right' });
        doc.text(`Date: ${new Date(request.createdAt).toLocaleDateString()}`, pageWidth - 14, 45, { align: 'right' });

        doc.setFontSize(18);
        doc.setFont('helvetica', 'bold');
        doc.text("Return Material Authorization Form", pageWidth / 2, 60, { align: 'center' });

        autoTable(doc, {
            body: [
                ['Name', request.requesterInfo.name || 'N/A'],
                ['Address', request.requesterInfo.address || 'N/A'],
                ['Phone Number', request.requesterInfo.phone || 'N/A'],
                ['Email Address', request.requesterInfo.email || 'N/A']
            ],
            startY: 68,
            theme: 'grid',
            styles: { fontSize: 9, cellPadding: 2 },
        });

        const productsY = (doc as any).lastAutoTable.finalY + 10;

        autoTable(doc, {
            head: [['#', 'Product Name', 'Model No.', 'Purchase Date', 'Qty', 'Serial Number(s)', 'Problem Description']],
            body: request.servicedProducts.flatMap((p, i) => {
                const serials = p.serialNumbers.length > 0 ? p.serialNumbers : ['N/A'];
                const masterRow = [
                    i + 1,
                    p.productName,
                    p.model,
                    new Date(p.purchaseDate).toLocaleDateString(),
                    p.quantity,
                    serials.join('\n'),
                    request.problemDescription
                ];
                return [masterRow];
            }),
            startY: productsY,
            theme: 'grid',
            headStyles: { fillColor: [41, 41, 41] },
            styles: { fontSize: 9, cellPadding: 2, valign: 'middle' },
            columnStyles: {
                0: { cellWidth: 10 },
                5: { cellWidth: 40 },
                6: { cellWidth: 'auto' },
            }
        });

        doc.output('dataurlnewwindow');
    };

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
        <div className="min-h-screen bg-gray-900">
            <header className="bg-gray-800 shadow-sm border-b border-gray-700">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex justify-between items-center py-4">
                        <div>
                            <h1 className="text-2xl font-bold text-white">Dealer Dashboard</h1>
                            <p className="text-sm text-gray-300">{user?.firmName} - Welcome, {user?.name}</p>
                        </div>
                        <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
                    </div>
                </div>
            </header>

            <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
                    <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Service Requests</CardTitle><FileText className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{serviceRequests.length}</div><p className="text-xs text-gray-400">Total requests</p></CardContent></Card>
                    <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{employees.length}</div><p className="text-xs text-gray-400">Active employees</p></CardContent></Card>
                    <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Products</CardTitle><Package className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{products.length}</div><p className="text-xs text-gray-400">Serviceable products</p></CardContent></Card>
                    <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Companies</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{companies.length}</div><p className="text-xs text-gray-400">Partner companies</p></CardContent></Card>
                </div>

                <Tabs defaultValue="requests" className="space-y-6">
                    <TabsList className="bg-gray-800 border-gray-700">
                        <TabsTrigger value="requests" className="data-[state=active]:bg-red-600">Manage Requests</TabsTrigger>
                        <TabsTrigger value="your-requests" className="data-[state=active]:bg-red-600">Your Service Requests</TabsTrigger>
                        <TabsTrigger value="employees" className="data-[state=active]:bg-red-600">Employees</TabsTrigger>
                        <TabsTrigger value="products" className="data-[state=active]:bg-red-600">Products</TabsTrigger>
                        <TabsTrigger value="companies" className="data-[state=active]:bg-red-600">Companies</TabsTrigger>
                    </TabsList>

                    <TabsContent value="requests" className="space-y-6">
                        <div className="flex flex-col md:flex-row gap-4">
                            <div className="flex-1">
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                                    <Input placeholder="Search by RMA or Requester..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
                                </div>
                            </div>
                            <div className="flex items-center gap-4">
                                <Select value={statusFilter} onValueChange={setStatusFilter}>
                                    <SelectTrigger className="w-full md:w-48 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="Filter by status" /></SelectTrigger>
                                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                        <SelectItem value="all">All Status</SelectItem>
                                        {Object.entries(statusLabels).map(([status, label]) => (<SelectItem key={status} value={status}>{label}</SelectItem>))}
                                    </SelectContent>
                                </Select>
                                <Button onClick={handleExportXlsx} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent" disabled={filteredRequests.length === 0}>
                                    <Download className="h-4 w-4 mr-2" />
                                    Export
                                </Button>
                                <Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />New Request</Button>
                            </div>
                        </div>
                        <Card className="bg-gray-800 border-gray-700">
                            <CardContent className="p-0">
                                <Table>
                                    <TableHeader><TableRow className="hover:bg-gray-700/50 border-gray-700"><TableHead className="text-white">RMA</TableHead><TableHead className="text-white">Requester</TableHead><TableHead className="text-white">Product</TableHead><TableHead className="text-white">Status</TableHead><TableHead className="text-white">Created</TableHead><TableHead className="text-white">Last Updated</TableHead><TableHead className="text-right text-white">Actions</TableHead></TableRow></TableHeader>
                                    <TableBody>
                                        {filteredRequests.map(req => (
                                            <TableRow key={req.id} className="hover:bg-gray-700/50 border-gray-700">
                                                <TableCell className="font-medium text-gray-300">{req.rmaCode}</TableCell>
                                                <TableCell className="text-gray-300">{req.requesterInfo.name}</TableCell>
                                                <TableCell className="text-gray-300">{req.servicedProducts[0]?.productName}{req.servicedProducts.length > 1 ? ` (+${req.servicedProducts.length - 1})` : ''}</TableCell>
                                                <TableCell><Badge className={`${statusColors[req.status]} text-white`}>{statusLabels[req.status]}</Badge></TableCell>
                                                <TableCell className="text-gray-300">{new Date(req.createdAt).toLocaleDateString()}</TableCell>
                                                <TableCell className="text-gray-300">{new Date(req.updatedAt).toLocaleDateString()}</TableCell>
                                                <TableCell className="text-right space-x-2">
                                                    <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => generateRMASlipPDF(req)}><Printer className="h-4 w-4" /></Button>
                                                    <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setViewingService(req)}><Eye className="h-4 w-4" /></Button>
                                                    <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setEditingService(req)}><Edit className="h-4 w-4" /></Button>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </CardContent>
                        </Card>
                    </TabsContent>

                    <TabsContent value="your-requests" className="space-y-6">
                        {loadingMyRequests ? (
                            <div className="text-center text-gray-400">Loading your service requests...</div>
                        ) : (
                            <div className="space-y-6">
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                                    <Input placeholder="Filter by RMA code or product name..." value={mySearchTerm} onChange={(e) => setMySearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
                                </div>

                                {filteredMyRequests.length > 0 ? filteredMyRequests.map(req => (
                                    <Card key={req.id} className="bg-gray-800 border-gray-700">
                                        <CardHeader>
                                            <div className="flex justify-between items-start">
                                                <div>
                                                    <CardTitle className="text-white">RMA: {req.rmaCode}</CardTitle>
                                                    <CardDescription className="text-gray-400">
                                                        Product: {req.servicedProducts[0]?.productName} {req.servicedProducts.length > 1 ? `(+${req.servicedProducts.length - 1} more)` : ''}
                                                    </CardDescription>
                                                </div>
                                                <p className="text-xs text-gray-500">Requested on: {new Date(req.createdAt).toLocaleDateString()}</p>
                                            </div>
                                        </CardHeader>
                                        <CardContent>
                                            <StatusTracker currentStatus={req.status} />
                                        </CardContent>
                                    </Card>
                                )) : (
                                    <div className="text-center py-12">
                                        <FileText className="mx-auto h-12 w-12 text-gray-500" />
                                        <h3 className="mt-2 text-lg font-medium text-white">No Service Requests Found</h3>
                                        <p className="mt-1 text-sm text-gray-400">You have not created any service requests with this phone number.</p>
                                    </div>
                                )}
                            </div>
                        )}
                    </TabsContent>


                    <TabsContent value="employees" className="space-y-6">
                        <div className="flex justify-between items-center">
                            <h2 className="text-xl font-semibold text-white">Employees</h2>
                            <Button onClick={() => setShowCreateEmployee(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Employee</Button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {employees.map((employee) => (
                                <Card key={employee.id} className="bg-gray-800 border-gray-700 flex flex-col">
                                    <CardHeader><div className="flex justify-between items-start"><div><CardTitle className="text-white">{employee.name}</CardTitle><CardDescription className="text-gray-400">{employee.email}</CardDescription></div><Badge variant={employee.status === "active" ? "default" : "secondary"} className={employee.status === "active" ? "bg-green-600" : "bg-gray-600"}>{employee.status}</Badge></div></CardHeader>
                                    <CardContent className="flex-grow space-y-1"><p><strong>Phone:</strong> {employee.phone}</p><p><strong>Role:</strong> {employee.role}</p><p><strong>Joined:</strong> {new Date(employee.createdAt).toLocaleDateString()}</p></CardContent>
                                    <div className="p-4 pt-0"><Button onClick={() => setEditingEmployee(employee)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Employee</Button></div>
                                </Card>
                            ))}
                        </div>
                    </TabsContent>

                    <TabsContent value="products" className="space-y-6">
                        <div className="flex justify-between items-center">
                            <h2 className="text-xl font-semibold text-white">Products</h2>
                            <Button onClick={() => setShowCreateProduct(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Product</Button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {products.map((product) => (
                                <Card key={product.id} className="bg-gray-800 border-gray-700 flex flex-col">
                                    <CardHeader><CardTitle className="text-white">{product.name}</CardTitle><CardDescription className="text-gray-400">{product.model}</CardDescription></CardHeader>
                                    <CardContent className="flex-grow space-y-2"><p><strong>Company:</strong> {product.companyName}</p><p><strong>Category:</strong> {product.category}</p><p><strong>Warranty:</strong> {product.warranty} months</p></CardContent>
                                    <div className="p-4 pt-0"><Button onClick={() => setEditingProduct(product)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Product</Button></div>
                                </Card>
                            ))}
                        </div>
                    </TabsContent>

                    <TabsContent value="companies" className="space-y-6">
                        <div className="flex justify-between items-center">
                            <h2 className="text-xl font-semibold text-white">Companies</h2>
                            <Button onClick={() => setShowCreateCompany(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Company</Button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {companies.map((company) => (
                                <Card key={company.id} className="bg-gray-800 border-gray-700 flex flex-col">
                                    <CardHeader><CardTitle className="text-white">{company.name}</CardTitle><CardDescription className="text-gray-400">{company.email}</CardDescription></CardHeader>
                                    <CardContent className="flex-grow space-y-1"><p><strong>Address:</strong> {company.address}</p><p><strong>Contact:</strong> {company.contact}</p>{company.website && (<p><strong>Website:</strong> {company.website}</p>)}</CardContent>
                                    <div className="p-4 pt-0"><Button onClick={() => setEditingCompany(company)} variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"><Edit className="h-4 w-4 mr-2" />Edit Company</Button></div>
                                </Card>
                            ))}
                        </div>
                    </TabsContent>
                </Tabs>
            </main>

            {/* Modals */}
            {showCreateEmployee && (<CreateEmployeeModal onClose={() => setShowCreateEmployee(false)} onSubmit={() => { setShowCreateEmployee(false); dataRefresh(); }} />)}
            {showCreateProduct && (<CreateProductModal companies={companies} onClose={() => setShowCreateProduct(false)} onSubmit={() => { setShowCreateProduct(false); dataRefresh(); }} />)}
            {showCreateCompany && (<CreateCompanyModal onClose={() => setShowCreateCompany(false)} onSubmit={() => { setShowCreateCompany(false); dataRefresh(); }} />)}
            {showCreateRequest && (<CreateServiceRequestModal onClose={() => setShowCreateRequest(false)} onSubmit={() => { setShowCreateRequest(false); dataRefresh(); }} />)}

            {editingEmployee && (<EditEmployeeModal employee={editingEmployee} onClose={() => setEditingEmployee(null)} onSubmit={() => { setEditingEmployee(null); dataRefresh(); }} />)}
            {editingProduct && (<EditProductModal product={editingProduct} onClose={() => setEditingProduct(null)} onSubmit={() => { setEditingProduct(null); dataRefresh(); }} />)}
            {editingCompany && (<EditCompanyModal company={editingCompany} onClose={() => setEditingCompany(null)} onSubmit={() => { setEditingCompany(null); dataRefresh(); }} />)}
            {editingService && (<EditServiceRequestModal service={editingService} onClose={() => setEditingService(null)} onSubmit={() => { setEditingService(null); dataRefresh(); }} />)}
            {viewingService && (<ServiceDetailsModal service={viewingService} onClose={() => setViewingService(null)} onStatusUpdate={() => { setViewingService(null); dataRefresh(); }} />)}
        </div>
    )
}
