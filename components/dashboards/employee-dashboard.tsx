"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Edit, Search, Eye, Printer } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { CreateProductModal } from "@/components/modals/create-product-modal"
import { CreateCompanyModal } from "@/components/modals/create-company-modal"
import { CreateServiceRequestModal } from "@/components/modals/create-service-request-modal"
import { EditProductModal } from "@/components/modals/edit-product-modal"
import { EditCompanyModal } from "@/components/modals/edit-company-modal"
import { EditServiceRequestModal } from "@/components/modals/edit-service-request-modal"
import { ServiceDetailsModal } from "@/components/modals/service-details-modal"
import { Badge } from "@/components/ui/badge"
import { StatusGroupModal } from "../modals/status-group-modal"
import jsPDF from "jspdf"
import autoTable from 'jspdf-autotable'
import JsBarcode from 'jsbarcode'

// --- Interfaces ---
interface Product { id: string; name: string; model: string; companyId: string; companyName: string; category: string; warranty: number; serviceCharge: number; }
interface Company { id: string; name: string; address: string; contact: string; email: string; website?: string; }
interface FirmDetails { name: string; address: string; email: string; type: string; phone: string; }
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";
interface StatusUpdate { id: string; status: string; updatedAt: string; updatedBy: string; details: Record<string, any>; editedAt?: string; editedBy?: string; }
interface ServicedItem { serialNumber: string; problemDescription: string; purchaseDate: string; inWarranty: boolean; serviceCharge: number; }
interface ServicedProduct { productId: string; productName: string; model: string; companyId: string; companyName: string; quantity: number; items: ServicedItem[]; }
interface ServiceRequest {
  id: string;
  rmaCode: string;
  requesterInfo: {
    _id: string;
    name?: string;
    phone?: string;
    address?: string;
    email?: string;
    type: 'customer' | 'dealer';
  };
  servicedProducts: ServicedProduct[];
  status: ServiceStatus;
  statusUpdates: StatusUpdate[];
  billImage?: string | null;
  billReferenceNo?: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  overallServiceCharge?: number;
}

const statusLabels: Record<ServiceStatus, string> = { in_for_service: "In for Service", gone_for_service: "Gone for Service", in_house_repair: "In House Repair", same_day_replacement: "Same Day Replacement", back_from_service: "Back from Service", rejected_for_service: "Rejected for Service", closed: "Closed", };
const statusColors: Record<ServiceStatus, string> = { in_for_service: "bg-blue-600", gone_for_service: "bg-yellow-600", in_house_repair: "bg-purple-600", same_day_replacement: "bg-green-600", back_from_service: "bg-emerald-600", rejected_for_service: "bg-red-600", closed: "bg-gray-500", };
const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];

export function EmployeeDashboard() {
  const { user, logout } = useAuth();
  const [firmDetails, setFirmDetails] = useState<FirmDetails | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [filteredRequests, setFilteredRequests] = useState<ServiceRequest[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [showCreateProduct, setShowCreateProduct] = useState(false);
  const [showCreateCompany, setShowCreateCompany] = useState(false);
  const [showCreateRequest, setShowCreateRequest] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [editingService, setEditingService] = useState<ServiceRequest | null>(null);
  const [viewingService, setViewingService] = useState<ServiceRequest | null>(null);
  const [showStatusGroup, setShowStatusGroup] = useState(false);
  const [selectedStatusGroup, setSelectedStatusGroup] = useState<{ label: string, requests: ServiceRequest[] } | null>(null);

  useEffect(() => {
    if (user?.firmId) {
      fetchProducts();
      fetchCompanies();
      fetchServiceRequests();
      fetchFirmDetails();
    }
  }, [user]);

  useEffect(() => {
    let filtered = serviceRequests;

    if (searchTerm) {
      const lowercasedFilter = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(request => {
        const matchesRma = request.rmaCode?.toLowerCase().includes(lowercasedFilter);
        const matchesPhone = request.requesterInfo?.phone?.toLowerCase().includes(lowercasedFilter);
        const matchesModel = request.servicedProducts?.some(p =>
          p.model?.toLowerCase().includes(lowercasedFilter)
        );
        const matchesSerial = request.servicedProducts?.some(p =>
          p.items?.some(item =>
            item.serialNumber?.toLowerCase().includes(lowercasedFilter)
          )
        );
        return matchesRma || matchesPhone || matchesModel || matchesSerial;
      });
    }

    if (statusFilter !== "all") {
      filtered = filtered.filter((request) => request.status === statusFilter);
    }
    setFilteredRequests(filtered);
  }, [serviceRequests, searchTerm, statusFilter]);

  const fetchProducts = async () => { try { const res = await fetch(`/api/firm-admin/products`); if (res.ok) setProducts(await res.json()) } catch (e) { console.error(e) } };
  const fetchCompanies = async () => { try { const res = await fetch(`/api/firm-admin/companies`); if (res.ok) setCompanies(await res.json()) } catch (e) { console.error(e) } };
  const fetchServiceRequests = async () => {
    try {
      const res = await fetch(`/api/employee/service-requests`);
      if (res.ok) {
        const data: ServiceRequest[] = await res.json();
        const sortedData = data.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        setServiceRequests(sortedData);
      }
    } catch (e) { console.error(e) }
  };
  const fetchFirmDetails = async () => {
    if (!user?.firmId) return;
    try {
      const res = await fetch(`/api/firms/${user.firmId}`);
      if (res.ok) setFirmDetails(await res.json());
    } catch (e) { console.error("Failed to fetch firm details", e); }
  };

  const handleStatusCardClick = (status: string, label: string) => {
    const requestsForStatus = serviceRequests.filter(req => req.status === status);
    setSelectedStatusGroup({ label, requests: requestsForStatus });
    setShowStatusGroup(true);
  };

  const generateRMASlipPDF = (request: ServiceRequest) => {
    if (!firmDetails) {
      console.error("Firm details are not loaded yet.");
      return;
    }

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    let totalItemCharge = 0;
    const overallCharge = request.overallServiceCharge || 0;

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
      styles: { fontSize: 9, cellPadding: 2, lineColor: [41, 41, 41], lineWidth: 0.2, },
    });

    const productsY = (doc as any).lastAutoTable.finalY + 10;

    const body = request.servicedProducts.flatMap((p) =>
      p.items.map((item) => {
        const charge = item.serviceCharge || 0;
        totalItemCharge += charge;
        return [
          p.productName,
          p.model,
          item.serialNumber || 'N/A',
          item.problemDescription || 'N/A',
          item.inWarranty ? 'Yes' : 'No',
          charge > 0 ? `Rs. ${charge.toFixed(2)}` : 'Rs. 0'
        ];
      })
    );

    const grandTotal = totalItemCharge + overallCharge;

    const footer = [];
    if (totalItemCharge > 0) {
      footer.push([
        { content: 'Total Item Charges:', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        { content: `Rs. ${totalItemCharge.toFixed(2)}`, styles: { halign: 'right' as const } }
      ]);
    }
    if (overallCharge > 0) {
      footer.push([
        { content: 'Additional Service Charge:', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        { content: `Rs. ${overallCharge.toFixed(2)}`, styles: { halign: 'right' as const } }
      ]);
    }
    if (grandTotal > 0) {
      footer.push([
        { content: 'Grand Total:', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        { content: `Rs. ${grandTotal.toFixed(2)}`, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }
      ]);
    }

    autoTable(doc, {
      head: [['Product', 'Model', 'Serial No.', 'Problem', 'Warranty', 'Charge']],
      body: body,
      foot: footer,
      startY: productsY,
      theme: 'grid',
      headStyles: { fillColor: [85, 85, 85], textColor: [255, 255, 255], fontStyle: 'bold' as const },
      footStyles: { fillColor: [230, 230, 230], textColor: [0, 0, 0] },
      styles: { fontSize: 8, cellPadding: 2, valign: 'middle', lineColor: [41, 41, 41], lineWidth: 0.2 },
    });

    // --- CHANGE: Add disclaimer and signature lines after the table ---
    let finalY = (doc as any).lastAutoTable.finalY + 10;

    if (grandTotal > 0) {
      doc.setFontSize(8);
      doc.setFont('helvetica', 'italic');
      doc.text("* This is just an estimate. Final service charge will be calculated based on the items used for the service.", 14, finalY);
      finalY += 10;
    }

    doc.output('dataurlnewwindow');
  };



  return (
    <div className="min-h-screen bg-gray-900">
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Operator Dashboard</h1>
              <p className="text-sm text-gray-300">{user?.firmName} - Welcome, {user?.name}</p>
            </div>
            <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
          </div>
        </div>
      </header>

      <main className="px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 mb-8">
          {Object.entries(statusLabels).map(([status, label]) => {
            const count = serviceRequests.filter((req) => req.status === status).length
            return (
              <div key={status} onClick={() => handleStatusCardClick(status, label)} className="cursor-pointer">
                <Card className="bg-gray-800 border-gray-700 hover:border-red-500 transition-colors">
                  <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-white">{label}</CardTitle></CardHeader>
                  <CardContent><div className="text-2xl font-bold text-white">{count}</div></CardContent>
                </Card>
              </div>
            )
          })}
        </div>

        <Tabs defaultValue="requests" className="space-y-6">
          <TabsList className="bg-gray-800 border-gray-700">
            <TabsTrigger value="requests" className="data-[state=active]:bg-red-600">Service Requests</TabsTrigger>
            <TabsTrigger value="products" className="data-[state=active]:bg-red-600">Products</TabsTrigger>
            <TabsTrigger value="companies" className="data-[state=active]:bg-red-600">Companies</TabsTrigger>
          </TabsList>

          <TabsContent value="requests" className="space-y-6">
            <div className="flex flex-col md:flex-row gap-4">
              <div className="flex-1">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                  <Input placeholder="Search by RMA, Model, Serial, or Phone..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
                </div>
              </div>
              <div className="flex gap-4">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-full md:w-48 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="Filter by status" /></SelectTrigger>
                  <SelectContent className="bg-gray-800 border-gray-600 text-white">
                    <SelectItem value="all">All Status</SelectItem>
                    {Object.entries(statusLabels).map(([status, label]) => (<SelectItem key={status} value={status}>{label}</SelectItem>))}
                  </SelectContent>
                </Select>
                <Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />New Request</Button>
              </div>
            </div>
            <Card className="bg-gray-800 border-gray-700">
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-gray-700/50 border-gray-700">
                      <TableHead className="px-2 py-2 text-white">RMA</TableHead>
                      <TableHead className="px-2 py-2 text-white">Requester</TableHead>
                      <TableHead className="px-2 py-2 text-white">Product</TableHead>
                      <TableHead className="px-2 py-2 text-white">Status</TableHead>
                      <TableHead className="px-2 py-2 text-white">Created</TableHead>
                      <TableHead className="px-2 py-2 text-white">Last Updated</TableHead>
                      <TableHead className="px-2 py-2 text-right text-white">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRequests.map(req => {
                      const isLocked = terminalStatuses.includes(req.status);
                      return (
                        <TableRow key={req.id} className="hover:bg-gray-700/50 border-gray-700">
                          <TableCell className="px-2 py-2 font-medium text-gray-300">{req.rmaCode}</TableCell>
                          <TableCell className="px-2 py-2 text-gray-300">{req.requesterInfo.name}</TableCell>
                          <TableCell className="px-2 py-2 text-gray-300">{req.servicedProducts[0]?.productName}{req.servicedProducts.length > 1 ? ` (+${req.servicedProducts.length - 1})` : ''}</TableCell>
                          <TableCell className="px-2 py-2"><Badge className={`${statusColors[req.status]} text-white`}>{statusLabels[req.status]}</Badge></TableCell>
                          <TableCell className="px-2 py-2 text-gray-300">{new Date(req.createdAt).toLocaleDateString()}</TableCell>
                          <TableCell className="px-2 py-2 text-gray-300">{new Date(req.updatedAt).toLocaleDateString()}</TableCell>
                          <TableCell className="px-2 py-2 text-right space-x-1">
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => generateRMASlipPDF(req)}><Printer className="h-4 w-4" /></Button>
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setViewingService(req)}><Eye className="h-4 w-4" /></Button>
                            <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-600" onClick={() => setEditingService(req)} disabled={isLocked}><Edit className="h-4 w-4" /></Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="products" className="space-y-6">
            <div className="flex justify-between items-center">
              <h2 className="text-xl font-semibold text-white">Products</h2>
              <Button onClick={() => setShowCreateProduct(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Add Product</Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {products.map((product) => (
                <Card key={product.id} className="bg-gray-800 border-gray-700 text-white flex flex-col justify-between">
                  <CardHeader className="flex flex-row items-start justify-between pb-3">
                    <div>
                      <CardTitle className="text-base font-bold">{product.name}</CardTitle>
                      <CardDescription className="text-xs text-gray-400 pt-1">{product.model}</CardDescription>
                    </div>
                    <Button variant="ghost" size="icon" className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2" onClick={() => setEditingProduct(product)}><Edit className="h-4 w-4" /></Button>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Company</span><span className="font-medium">{product.companyName}</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Category</span><span className="font-medium">{product.category}</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Warranty</span><span className="font-medium">{product.warranty} months</span></div>
                    <div className="flex justify-between items-center"><span className="text-gray-400">Service Charge</span><span className="font-medium">₹{product.serviceCharge}</span></div>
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
                    <Button variant="ghost" size="icon" className="text-gray-400 hover:text-white hover:bg-gray-700 -mt-2 -mr-2" onClick={() => setEditingCompany(company)}><Edit className="h-4 w-4" /></Button>
                  </CardHeader>
                  <CardContent className="text-sm space-y-3">
                    <div className="border-t border-gray-700 pt-3 space-y-1"><span className="text-gray-400 text-xs">Address</span><p className="font-medium leading-snug">{company.address}</p></div>
                    <div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Contact</span><span className="font-mono">{company.contact}</span></div>
                    {company.website && (<div className="flex justify-between items-center border-t border-gray-700 pt-3"><span className="text-gray-400">Website</span><a href={`https://${company.website.replace(/^(https?:\/\/)?/, '')}`} target="_blank" rel="noopener noreferrer" className="font-medium text-red-400 hover:underline">{company.website.replace(/^(https?:\/\/)?(www\.)?/, '')}</a></div>)}
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {showCreateProduct && (<CreateProductModal companies={companies} onClose={() => setShowCreateProduct(false)} onSubmit={() => { setShowCreateProduct(false); fetchProducts(); }} />)}
      {showCreateCompany && (<CreateCompanyModal onClose={() => setShowCreateCompany(false)} onSubmit={() => { setShowCreateCompany(false); fetchCompanies(); }} />)}
      {showCreateRequest && (<CreateServiceRequestModal onClose={() => setShowCreateRequest(false)} onSubmit={() => { setShowCreateRequest(false); fetchServiceRequests(); }} />)}
      {editingProduct && (<EditProductModal product={editingProduct} companies={companies} onClose={() => setEditingProduct(null)} onSubmit={() => { setEditingProduct(null); fetchProducts(); }} />)}
      {editingCompany && (<EditCompanyModal company={editingCompany} onClose={() => setEditingCompany(null)} onSubmit={() => { setEditingCompany(null); fetchCompanies(); }} />)}
      {editingService && (<EditServiceRequestModal service={editingService} onClose={() => setEditingService(null)} onSubmit={() => { setEditingService(null); fetchServiceRequests(); }} />)}
      {viewingService && (
        <ServiceDetailsModal
          firmDetails={firmDetails}
          service={viewingService}
          onClose={() => setViewingService(null)}
          onStatusUpdate={() => { setViewingService(null); fetchServiceRequests(); }}
        />
      )}
      {showStatusGroup && selectedStatusGroup && (
        <StatusGroupModal
          statusLabel={selectedStatusGroup.label}
          requests={selectedStatusGroup.requests}
          onClose={() => setShowStatusGroup(false)}
          onViewDetails={(req) => { setShowStatusGroup(false); setViewingService(req); }}
          onEditDetails={(req) => { setShowStatusGroup(false); setEditingService(req); }}
        />
      )}
    </div>
  )
}