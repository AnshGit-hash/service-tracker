"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Users, Package, Building2, Edit, Search, Eye, FileText, Printer, Download } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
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

export function DistributorDashboard() {
  const { user, logout } = useAuth()
  const [firmDetails, setFirmDetails] = useState<FirmDetails | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [companies, setCompanies] = useState<Company[]>([])
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [filteredRequests, setFilteredRequests] = useState<ServiceRequest[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const [showCreateEmployee, setShowCreateEmployee] = useState(false)
  const [showCreateProduct, setShowCreateProduct] = useState(false)
  const [showCreateCompany, setShowCreateCompany] = useState(false)
  const [showCreateRequest, setShowCreateRequest] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [editingService, setEditingService] = useState<ServiceRequest | null>(null);
  const [viewingService, setViewingService] = useState<ServiceRequest | null>(null);

  useEffect(() => {
    if (user?.firmId) {
      fetchEmployees();
      fetchProducts();
      fetchCompanies();
      fetchServiceRequests();
      fetchFirmDetails();
    }
  }, [user])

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

  const fetchEmployees = async () => { try { const res = await fetch(`/api/firm-admin/employees`); if (res.ok) setEmployees(await res.json()) } catch (e) { console.error(e) } }
  const fetchProducts = async () => { try { const res = await fetch(`/api/firm-admin/products`); if (res.ok) setProducts(await res.json()) } catch (e) { console.error(e) } }
  const fetchCompanies = async () => { try { const res = await fetch(`/api/firm-admin/companies`); if (res.ok) setCompanies(await res.json()) } catch (e) { console.error(e) } }
  const fetchServiceRequests = async () => { try { const res = await fetch(`/api/employee/service-requests`); if (res.ok) setServiceRequests(await res.json()) } catch (e) { console.error(e) } };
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
      "Products", "Problem Description", "Created Date", "Created By", "Last Updated",
      "Bill Reference No.", "Bill Image URL", "RMA Slip URL"
    ];

    const rows = dataToExport.map(req => {
      const domain = typeof window !== 'undefined' ? window.location.origin : '';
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
        "Bill Image URL": req.billImage ? `${domain}${req.billImage}` : 'N/A',
      };
    });

    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(rows, { header: headers });

    const colWidths = [
      { wch: 15 }, { wch: 20 }, { wch: 15 }, { wch: 25 }, { wch: 15 }, { wch: 30 }, { wch: 40 },
      { wch: 60 }, { wch: 60 }, { wch: 20 }, { wch: 20 }, { wch: 20 },
      { wch: 15 }, { wch: 15 }, { wch: 20 }, { wch: 50 }, { wch: 50 }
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

  return (
    <div className="min-h-screen bg-gray-900">
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="max-w-screen-xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Distributor Dashboard</h1>
              <p className="text-sm text-gray-300">{user?.firmName} - Welcome, {user?.name}</p>
            </div>
            <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
          </div>
        </div>
      </header>

      <main className="max-w-screen-xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Service Requests</CardTitle><FileText className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{serviceRequests.length}</div><p className="text-xs text-gray-400">Total requests</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Employees</CardTitle><Users className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{employees.length}</div><p className="text-xs text-gray-400">Active employees</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Products</CardTitle><Package className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{products.length}</div><p className="text-xs text-gray-400">Serviceable products</p></CardContent></Card>
          <Card className="bg-gray-800 border-gray-700"><CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2"><CardTitle className="text-sm font-medium text-white">Companies</CardTitle><Building2 className="h-4 w-4 text-red-500" /></CardHeader><CardContent><div className="text-2xl font-bold text-white">{companies.length}</div><p className="text-xs text-gray-400">Partner companies</p></CardContent></Card>
        </div>

        <Tabs defaultValue="requests" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700">
            <TabsTrigger value="requests" className="data-[state=active]:bg-red-600">Service Requests</TabsTrigger>
            <TabsTrigger value="employees" className="data-[state=active]:bg-red-600">Employees</TabsTrigger>
            <TabsTrigger value="products" className="data-[state=active]:bg-red-600">Products</TabsTrigger>
            <TabsTrigger value="companies" className="data-[state=active]:bg-red-600">Companies</TabsTrigger>
          </TabsList>

          <TabsContent value="requests" className="space-y-6">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="flex-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                  <Input placeholder="Search by RMA, Requester, or Serial No..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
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
                  <TableHeader>
                    <TableRow className="hover:bg-gray-700/50 border-gray-700">
                      <TableHead className="text-white w-[140px] px-4">RMA</TableHead>
                      <TableHead className="text-white min-w-[180px] px-4">Requester</TableHead>
                      <TableHead className="text-white min-w-[250px] px-4">Product</TableHead>
                      <TableHead className="text-white w-[180px] px-4">Status</TableHead>
                      <TableHead className="text-white w-[120px] px-4">Created</TableHead>
                      <TableHead className="text-white w-[120px] px-4">Updated</TableHead>
                      <TableHead className="text-right text-white w-[150px] px-4">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRequests.map(req => (
                      <TableRow key={req.id} className="hover:bg-gray-700/50 border-gray-700">
                        <TableCell className="font-medium text-gray-300 py-2 px-4 whitespace-nowrap">{req.rmaCode}</TableCell>
                        <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap">{req.requesterInfo.name}</TableCell>
                        <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap truncate max-w-xs">
                          {req.servicedProducts[0]?.productName}{req.servicedProducts.length > 1 ? ` (+${req.servicedProducts.length - 1})` : ''}
                        </TableCell>
                        <TableCell className="py-2 px-4">
                          <Badge className={`${statusColors[req.status]} text-white whitespace-nowrap`}>{statusLabels[req.status]}</Badge>
                        </TableCell>
                        <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap">{new Date(req.createdAt).toLocaleDateString()}</TableCell>
                        <TableCell className="text-gray-300 py-2 px-4 whitespace-nowrap">{new Date(req.updatedAt).toLocaleDateString()}</TableCell>
                        <TableCell className="py-2 px-4">
                          <div className="flex items-center justify-end space-x-2">
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => generateRMASlipPDF(req)}><Printer className="h-4 w-4" /></Button>
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setViewingService(req)}><Eye className="h-4 w-4" /></Button>
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setEditingService(req)}><Edit className="h-4 w-4" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="employees" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Employees</h2>
              <Button onClick={() => setShowCreateEmployee(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Employee</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {employees.map((employee) => (
                <Card key={employee.id} className="bg-gray-800 border-gray-700 text-white">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div>
                      <CardTitle className="text-base font-bold">{employee.name}</CardTitle>
                      <CardDescription className="text-xs text-gray-400 pt-1">{employee.email}</CardDescription>
                    </div>
                    <div className="flex items-center gap-x-2 -mt-2 -mr-2">
                      <Badge variant="outline" className={`text-xs capitalize ${employee.status === "active" ? "border-green-600/50 text-green-400 bg-green-500/10" : "border-gray-600 text-gray-400 bg-gray-500/10"}`}>
                        {employee.status}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-gray-400 hover:text-white hover:bg-gray-700"
                        onClick={() => setEditingEmployee(employee)}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3">
                      <span className="text-gray-400">Phone</span>
                      <span className="font-mono text-white">{employee.phone}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-400">Role</span>
                      <span className="font-medium">{employee.role}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-400">Joined</span>
                      <span className="font-medium">{new Date(employee.createdAt).toLocaleDateString()}</span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="products" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Products</h2>
              <Button onClick={() => setShowCreateProduct(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Product</Button>
            </div>
            {/* The grid is now more responsive and uses a smaller gap */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {products.map((product) => (
                // Card redesign starts here
                <Card key={product.id} className="bg-gray-800 border-gray-700 text-white flex flex-col justify-between">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div>
                      <CardTitle className="text-base font-bold">{product.name}</CardTitle>
                      <CardDescription className="text-xs text-gray-400 pt-1">{product.model}</CardDescription>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2"
                      onClick={() => setEditingProduct(product)}
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3">
                      <span className="text-gray-400">Company</span>
                      <span className="font-medium">{product.companyName}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-400">Category</span>
                      <span className="font-medium">{product.category}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-400">Warranty</span>
                      <span className="font-medium">{product.warranty} months</span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="companies" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Companies</h2>
              <Button onClick={() => setShowCreateCompany(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Company</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {companies.map((company) => (
                <Card key={company.id} className="bg-gray-800 border-gray-700 text-white">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div>
                      <CardTitle className="text-base font-bold">{company.name}</CardTitle>
                      <CardDescription className="text-xs text-gray-400 pt-1">{company.email}</CardDescription>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2"
                      onClick={() => setEditingCompany(company)}
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="border-t border-gray-700 pt-3 space-y-1">
                      <span className="text-gray-400 text-xs">Address</span>
                      <p className="font-medium leading-snug">{company.address}</p>
                    </div>
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3">
                      <span className="text-gray-400">Contact</span>
                      <span className="font-mono">{company.contact}</span>
                    </div>
                    {company.website && (
                      <div className="flex justify-between items-center border-t border-gray-700 pt-3">
                        <span className="text-gray-400">Website</span>
                        <a href={`https://${company.website.replace(/^(https?:\/\/)?/, '')}`} target="_blank" rel="noopener noreferrer" className="font-medium text-red-400 hover:underline">
                          {company.website.replace(/^(https?:\/\/)?(www\.)?/, '')}
                        </a>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {/* Modals */}
      {showCreateEmployee && (<CreateEmployeeModal onClose={() => setShowCreateEmployee(false)} onSubmit={() => { setShowCreateEmployee(false); fetchEmployees(); }} />)}
      {showCreateProduct && (<CreateProductModal companies={companies} onClose={() => setShowCreateProduct(false)} onSubmit={() => { setShowCreateProduct(false); fetchProducts(); }} />)}
      {showCreateCompany && (<CreateCompanyModal onClose={() => setShowCreateCompany(false)} onSubmit={() => { setShowCreateCompany(false); fetchCompanies(); }} />)}
      {showCreateRequest && (<CreateServiceRequestModal onClose={() => setShowCreateRequest(false)} onSubmit={() => { setShowCreateRequest(false); fetchServiceRequests(); }} />)}

      {editingEmployee && (<EditEmployeeModal employee={editingEmployee} onClose={() => setEditingEmployee(null)} onSubmit={() => { setEditingEmployee(null); fetchEmployees(); }} />)}
      {editingProduct && (<EditProductModal product={editingProduct} onClose={() => setEditingProduct(null)} onSubmit={() => { setEditingProduct(null); fetchProducts(); }} />)}
      {editingCompany && (<EditCompanyModal company={editingCompany} onClose={() => setEditingCompany(null)} onSubmit={() => { setEditingCompany(null); fetchCompanies(); }} />)}
      {editingService && (<EditServiceRequestModal service={editingService} onClose={() => setEditingService(null)} onSubmit={() => { setEditingService(null); fetchServiceRequests(); }} />)}
      {viewingService && (<ServiceDetailsModal service={viewingService} onClose={() => setViewingService(null)} onStatusUpdate={() => { setViewingService(null); fetchServiceRequests(); }} />)}
    </div>
  )
}
