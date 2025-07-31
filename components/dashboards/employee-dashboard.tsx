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

interface StatusUpdate {
  status: string;
  updatedAt: string;
  updatedBy: string;
  details: Record<string, any>;
}

interface ServiceRequest {
  id: string
  rmaCode: string
  customerName: string
  phone: string
  address: string
  firmBilledWith: string
  productName: string
  productModel: string
  productId: string;
  companyName: string
  companyId: string | null;
  serialNumber: string
  purchaseDate: string
  problem: string
  inWarranty: boolean;
  warrantyStatus: "in_warranty" | "out_of_warranty"
  estimatedCost?: number | null
  finalCost?: number | null
  status:
  | "in_for_service"
  | "gone_for_service"
  | "in_house_repair"
  | "same_day_replacement"
  | "back_from_service"
  | "rejected_for_service"
  createdAt: string
  updatedAt: string
  createdBy: string
  statusUpdates: StatusUpdate[]
  billReferenceNo?: string | null;
  customerEmail?: string | null;
}

const statusColors = {
  in_for_service: "bg-blue-600",
  gone_for_service: "bg-yellow-600",
  in_house_repair: "bg-purple-600",
  same_day_replacement: "bg-green-600",
  back_from_service: "bg-emerald-600",
  rejected_for_service: "bg-red-600",
}

const statusLabels = {
  in_for_service: "In for Service",
  gone_for_service: "Gone for Service",
  in_house_repair: "In House Repair",
  same_day_replacement: "Same Day Replacement",
  back_from_service: "Back from Service",
  rejected_for_service: "Rejected for Service",
}

export function EmployeeDashboard() {
  const { user, logout } = useAuth()
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([])
  const [filteredRequests, setFilteredRequests] = useState<ServiceRequest[]>([])
  const [searchTerm, setSearchTerm] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [showCreateRequest, setShowCreateRequest] = useState(false)
  const [showServiceDetails, setShowServiceDetails] = useState(false)
  const [selectedService, setSelectedService] = useState<ServiceRequest | null>(null)
  const [showStatusGroup, setShowStatusGroup] = useState(false)
  const [selectedStatusGroup, setSelectedStatusGroup] = useState<{ label: string, requests: ServiceRequest[] } | null>(null)
  const [editingService, setEditingService] = useState<ServiceRequest | null>(null);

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
        const requestsWithFirmName = data.map((req: Omit<ServiceRequest, 'firmBilledWith'>) => ({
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
    let filtered = serviceRequests
    if (searchTerm) {
      filtered = filtered.filter(
        (request) =>
          request.customerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
          request.rmaCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
          request.productName.toLowerCase().includes(searchTerm.toLowerCase()) ||
          request.serialNumber.toLowerCase().includes(searchTerm.toLowerCase()),
      )
    }
    if (statusFilter !== "all") {
      filtered = filtered.filter((request) => request.status === statusFilter)
    }
    setFilteredRequests(filtered)
  }

  const handleViewDetails = (service: ServiceRequest) => {
    setSelectedService(service)
    setShowServiceDetails(true)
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
      {/* Header */}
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

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Stats Cards */}
        <div className="grid grid-cols-1 md:grid-cols-6 gap-4 mb-8">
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

        {/* Search and Filter */}
        <div className="flex flex-col md:flex-row gap-4 mb-6">
          <div className="flex-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
              <Input placeholder="Search..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
            </div>
          </div>
          <div className="flex gap-4">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-48 bg-gray-800 border-gray-600 text-white"><SelectValue placeholder="Filter by status" /></SelectTrigger>
              <SelectContent className="bg-gray-800 border-gray-600">
                <SelectItem value="all">All Status</SelectItem>
                {Object.entries(statusLabels).map(([status, label]) => (<SelectItem key={status} value={status}>{label}</SelectItem>))}
              </SelectContent>
            </Select>
            <Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />New Service Request</Button>
          </div>
        </div>

        {/* Service Requests Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredRequests.map((request) => (
            <Card key={request.id} className="bg-gray-800 border-gray-700 hover:border-red-500 transition-colors">
              <CardHeader className="pb-3">
                <div className="flex justify-between items-start">
                  <div>
                    <CardTitle className="text-white text-lg">{request.customerName}</CardTitle>
                    <CardDescription className="text-gray-400">RMA: {request.rmaCode}</CardDescription>
                  </div>
                  <Badge className={`${statusColors[request.status]} text-white`}>{statusLabels[request.status]}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="text-sm text-gray-300">
                  <p><strong>Product:</strong> {request.productName}</p>
                  <p><strong>Problem:</strong> {request.problem.substring(0, 50)}...</p>
                </div>
                <div className="flex justify-between items-center">
                  <Badge variant={request.warrantyStatus === "in_warranty" ? "default" : "secondary"}>{request.warrantyStatus === "in_warranty" ? "In Warranty" : "Out of Warranty"}</Badge>
                  {request.warrantyStatus === "out_of_warranty" && (request.finalCost || request.estimatedCost) && (<span className="text-red-400 font-semibold">₹{request.finalCost || request.estimatedCost}</span>)}
                </div>
                <div className="flex gap-2 pt-2">
                  <Button onClick={() => handleViewDetails(request)} className="flex-1 bg-gray-700 hover:bg-gray-600 text-white" size="sm"><Eye className="h-3 w-3 mr-2" />View Details</Button>
                  <Button onClick={() => setEditingService(request)} variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent" size="sm"><Edit className="h-3 w-3 mr-2" />Edit</Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {filteredRequests.length === 0 && (
          <div className="text-center py-12">
            <div className="text-gray-400 text-lg mb-4">{searchTerm || statusFilter !== "all" ? "No matching service requests found" : "No service requests yet"}</div>
            <Button onClick={() => setShowCreateRequest(true)} className="bg-red-600 hover:bg-red-700"><Plus className="h-4 w-4 mr-2" />Create your first service request</Button>
          </div>
        )}
      </main>

      {/* Modals */}
      {showCreateRequest && (<CreateServiceRequestModal onClose={() => setShowCreateRequest(false)} onSubmit={() => { setShowCreateRequest(false); fetchServiceRequests(); }} />)}
      {showServiceDetails && selectedService && (<ServiceDetailsModal service={selectedService} onClose={() => { setShowServiceDetails(false); setSelectedService(null); }} onStatusUpdate={handleStatusUpdate} />)}
      {showStatusGroup && selectedStatusGroup && (
        <StatusGroupModal
          statusLabel={selectedStatusGroup.label}
          requests={selectedStatusGroup.requests}
          onClose={() => setShowStatusGroup(false)}
          onViewDetails={(partialRequest) => {
            const fullRequest = serviceRequests.find(req => req.id === partialRequest.id);
            if (fullRequest) {
              setShowStatusGroup(false);
              handleViewDetails(fullRequest);
            }
          }}
          onEditDetails={(partialRequest) => {
            const fullRequest = serviceRequests.find(req => req.id === partialRequest.id);
            if (fullRequest) {
              setShowStatusGroup(false);
              setEditingService(fullRequest);
            }
          }}
        />
      )}
      {editingService && (
        <EditServiceRequestModal
          service={editingService}
          onClose={() => setEditingService(null)}
          onSubmit={() => {
            setEditingService(null);
            fetchServiceRequests();
          }}
        />
      )}
    </div>
  )
}
