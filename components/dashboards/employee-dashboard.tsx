"use client"

import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Plus, LogOut, Search, Eye, Edit } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CreateServiceRequestModal } from "@/components/modals/create-service-request-modal"
import { ServiceDetailsModal } from "@/components/modals/service-details-modal"
import { Badge } from "@/components/ui/badge"
import { StatusGroupModal } from "@/components/modals/status-group-modal"
import { EditServiceRequestModal } from "@/components/modals/edit-service-request-modal"

// **MODIFIED**: Added 'closed' status
type ServiceStatus = "in_for_service" | "gone_for_service" | "in_house_repair" | "same_day_replacement" | "back_from_service" | "rejected_for_service" | "closed";

interface StatusUpdate {
  id: string;
  status: string;
  updatedAt: string;
  updatedBy: string;
  details: Record<string, any>;
  editedAt?: string;
  editedBy?: string;
}

interface ServicedProduct {
  productId: string;
  productName: string;
  model: string;
  companyId: string;
  companyName: string;
  serviceCharge: number;
  quantity: number;
  serialNumbers: string[];
  purchaseDate: string;
  inWarranty: boolean;
}

interface ServiceRequest {
  id: string;
  rmaCode: string;
  requesterType: 'customer' | 'dealer';
  requesterInfo: {
    name?: string;
    phone?: string;
    address?: string;
    dealerId?: string;
  };
  servicedProducts: ServicedProduct[];
  problemDescription: string;
  firmBilledWith: string;
  status: ServiceStatus;
  statusUpdates: StatusUpdate[];
  estimatedCost?: number | null;
  finalCost?: number | null;
  billImage?: string | null;
  billReferenceNo?: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

// **MODIFIED**: Added 'closed' status color
const statusColors = {
  in_for_service: "bg-blue-600",
  gone_for_service: "bg-yellow-600",
  in_house_repair: "bg-purple-600",
  same_day_replacement: "bg-green-600",
  back_from_service: "bg-emerald-600",
  rejected_for_service: "bg-red-600",
  closed: "bg-gray-500",
};

// **MODIFIED**: Added 'closed' status label
const statusLabels = {
  in_for_service: "In for Service",
  gone_for_service: "Gone for Service",
  in_house_repair: "In House Repair",
  same_day_replacement: "Same Day Replacement",
  back_from_service: "Back from Service",
  rejected_for_service: "Rejected for Service",
  closed: "Closed",
};

// **NEW**: Define terminal statuses that lock the request for employees
const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];

export function EmployeeDashboard() {
  const { user, logout } = useAuth()
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([])
  const [filteredRequests, setFilteredRequests] = useState<ServiceRequest[]>([])
  const [searchTerm, setSearchTerm] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [showCreateRequest, setShowCreateRequest] = useState(false)
  const [showServiceDetails, setShowServiceDetails] = useState<ServiceRequest | null>(null)
  const [editingService, setEditingService] = useState<ServiceRequest | null>(null);
  const [showStatusGroup, setShowStatusGroup] = useState(false)
  const [selectedStatusGroup, setSelectedStatusGroup] = useState<{ label: string, requests: ServiceRequest[] } | null>(null)

  useEffect(() => {
    if (user?.firmId) {
      fetchServiceRequests()
    }
  }, [user])

  useEffect(() => {
    filterRequests()
  }, [serviceRequests, searchTerm, statusFilter])

  const fetchServiceRequests = async () => {
    try {
      const response = await fetch(`/api/employee/service-requests`)
      if (response.ok) {
        const data = await response.json()
        const requestsWithFirmName = data.map((req: ServiceRequest) => ({
          ...req,
          firmBilledWith: user?.firmName || "Unknown Firm",
        }))
        setServiceRequests(requestsWithFirmName)
      } else {
        setServiceRequests([])
      }
    } catch (error) {
      console.error("Error fetching service requests:", error)
      setServiceRequests([])
    }
  }

  const filterRequests = () => {
    let filtered = serviceRequests;
    if (searchTerm) {
      const lowercasedFilter = searchTerm.toLowerCase();
      filtered = filtered.filter(request =>
        request.rmaCode.toLowerCase().includes(lowercasedFilter) ||
        (request.requesterInfo.name && request.requesterInfo.name.toLowerCase().includes(lowercasedFilter)) ||
        request.servicedProducts.some(p =>
          p.productName.toLowerCase().includes(lowercasedFilter) ||
          p.serialNumbers.some(sn => sn.toLowerCase().includes(lowercasedFilter))
        )
      );
    }
    if (statusFilter !== "all") {
      filtered = filtered.filter((request) => request.status === statusFilter)
    }
    setFilteredRequests(filtered)
  }

  const handleStatusUpdate = () => {
    fetchServiceRequests();
  }

  const handleStatusCardClick = (status: string, label: string) => {
    const requestsForStatus = serviceRequests.filter(req => req.status === status);
    setSelectedStatusGroup({ label, requests: requestsForStatus });
    setShowStatusGroup(true);
  };

  return (
    <div className="min-h-screen bg-gray-900">
      <header className="bg-gray-800 shadow-sm border-b border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-2xl font-bold text-white">Employee Dashboard</h1>
              <p className="text-sm text-gray-300">{user?.firmName} - Welcome, {user?.name}</p>
            </div>
            <div className="flex items-center space-x-4">
              <Button onClick={logout} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><LogOut className="h-4 w-4 mr-2" />Logout</Button>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* **MODIFIED**: Grid now accommodates 7 status cards */}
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

        <div className="flex flex-col md:flex-row gap-4 mb-6">
          <div className="flex-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
              <Input placeholder="Search by RMA, Requester, Product, or Serial No." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
            </div>
          </div>
          <div className="flex gap-4">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-48 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="Filter by status" /></SelectTrigger>
              <SelectContent className="bg-gray-800 border-gray-600 text-white">
                <SelectItem value="all">All Status</SelectItem>
                {Object.entries(statusLabels).map(([status, label]) => (<SelectItem key={status} value={status}>{label}</SelectItem>))}
              </SelectContent>
            </Select>
            <Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />New Service Request</Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredRequests.map((request) => {
            const firstProduct = request.servicedProducts && request.servicedProducts[0];
            const totalQuantity = request.servicedProducts ? request.servicedProducts.reduce((sum, p) => sum + p.quantity, 0) : 0;
            const isAnyOutOfWarranty = request.servicedProducts ? request.servicedProducts.some(p => !p.inWarranty) : false;

            // **NEW**: Check if the card should be locked for the current user
            const isLocked = terminalStatuses.includes(request.status) && user?.role !== 'firmAdmin';

            return (
              // **MODIFIED**: Apply grey-out style if the request is locked
              <Card key={request.id} className={`bg-gray-800 border-gray-700 transition-colors ${isLocked ? 'opacity-70 border-gray-800' : 'hover:border-red-500'}`}>
                <CardHeader className="pb-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <CardTitle className="text-white text-lg">{request.requesterInfo.name || 'N/A'}</CardTitle>
                      <CardDescription className="text-gray-400">RMA: {request.rmaCode}</CardDescription>
                    </div>
                    <Badge className={`${statusColors[request.status]} text-white`}>{statusLabels[request.status]}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="text-sm text-gray-300">
                    <p><strong>Product(s):</strong> {firstProduct ? `${firstProduct.productName} ${request.servicedProducts.length > 1 ? `(+${request.servicedProducts.length - 1} more)` : ''}` : 'N/A'}</p>
                    <p><strong>Total Items:</strong> {totalQuantity}</p>
                  </div>
                  <div className="flex justify-between items-center">
                    <Badge variant={isAnyOutOfWarranty ? "secondary" : "default"}>{isAnyOutOfWarranty ? "Out of Warranty Items" : "All In Warranty"}</Badge>
                    {(request.finalCost || request.estimatedCost) && (<span className="text-red-400 font-semibold">₹{request.finalCost || request.estimatedCost}</span>)}
                  </div>
                  <div className="flex gap-2 pt-2">
                    <Button onClick={() => setShowServiceDetails(request)} className="flex-1 bg-gray-700 hover:bg-gray-600 text-white" size="sm"><Eye className="h-3 w-3 mr-2" />View Details</Button>
                    {/* **MODIFIED**: Edit button is disabled if the request is locked */}
                    <Button onClick={() => setEditingService(request)} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent" size="sm" disabled={isLocked}>
                      <Edit className="h-3 w-3 mr-2" />Edit
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>

        {filteredRequests.length === 0 && (
          <div className="text-center py-12">
            <div className="text-gray-400 text-lg mb-4">{searchTerm || statusFilter !== "all" ? "No matching service requests found" : "No service requests yet"}</div>
            <Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Create your first service request</Button>
          </div>
        )}
      </main>

      {showCreateRequest && (<CreateServiceRequestModal onClose={() => setShowCreateRequest(false)} onSubmit={() => { setShowCreateRequest(false); fetchServiceRequests(); }} />)}
      {showServiceDetails && (<ServiceDetailsModal service={showServiceDetails} onClose={() => { setShowServiceDetails(null); fetchServiceRequests(); }} onStatusUpdate={handleStatusUpdate} />)}
      {editingService && (<EditServiceRequestModal service={editingService} onClose={() => setEditingService(null)} onSubmit={() => { setEditingService(null); fetchServiceRequests(); }} />)}
      {showStatusGroup && selectedStatusGroup && (
        <StatusGroupModal
          statusLabel={selectedStatusGroup.label}
          requests={selectedStatusGroup.requests}
          onClose={() => setShowStatusGroup(false)}
          onViewDetails={(req) => {
            setShowStatusGroup(false);
            setShowServiceDetails(req);
          }}
          onEditDetails={(req) => {
            setShowStatusGroup(false);
            setEditingService(req);
          }}
        />
      )}
    </div>
  )
}
