"use client"
import { useState, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { X, Calendar, Phone, MapPin, Package, Hash, DollarSign, AlertCircle, FileImage, ZoomIn, ZoomOut, RotateCcw, History, User, FileText, Pencil, Building } from "lucide-react"
import { StatusUpdateDetailsModal } from "./status-update-details-modal"
import { EditStatusUpdateModal } from "./edit-status-update-modal"
import { useAuth } from "@/components/auth-provider" // **NEW**: Import useAuth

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

interface ServiceDetailsModalProps {
  service: ServiceRequest
  onClose: () => void
  onStatusUpdate: () => void
}

// **MODIFIED**: Added 'closed' status option
const statusOptions: { value: ServiceStatus, label: string, color: string }[] = [
  { value: "in_for_service", label: "In for Service", color: "bg-blue-600" },
  { value: "gone_for_service", label: "Gone for Service", color: "bg-yellow-600" },
  { value: "in_house_repair", label: "In House Repair", color: "bg-purple-600" },
  { value: "same_day_replacement", label: "Same Day Replacement", color: "bg-green-600" },
  { value: "back_from_service", label: "Back from Service", color: "bg-emerald-600" },
  { value: "rejected_for_service", label: "Rejected for Service", color: "bg-red-600" },
  { value: "closed", label: "Closed", color: "bg-gray-500" },
]

// **NEW**: Define terminal statuses
const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];

const ImageViewer = ({ src, onClose }: { src: string, onClose: () => void }) => {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [startDrag, setStartDrag] = useState({ x: 0, y: 0 });

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const newScale = scale + (e.deltaY > 0 ? -0.1 : 0.1);
    setScale(Math.min(Math.max(0.5, newScale), 5));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    setStartDrag({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPosition({ x: e.clientX - startDrag.x, y: e.clientY - startDrag.y });
  };

  const handleMouseUpOrLeave = () => setIsDragging(false);
  const resetTransform = () => { setScale(1); setPosition({ x: 0, y: 0 }); };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-80 flex items-center justify-center p-4 z-[60] cursor-grab" onClick={onClose} onMouseMove={handleMouseMove} onMouseUp={handleMouseUpOrLeave} onMouseLeave={handleMouseUpOrLeave}>
      <div className="absolute top-4 right-4 flex items-center gap-2 z-[70]">
        <Button onClick={(e) => { e.stopPropagation(); setScale(s => Math.min(s + 0.2, 5)); }} variant="outline" size="icon" className="bg-gray-800 text-white border-gray-600 hover:bg-gray-700"><ZoomIn className="h-4 w-4" /></Button>
        <Button onClick={(e) => { e.stopPropagation(); setScale(s => Math.max(s - 0.2, 0.5)); }} variant="outline" size="icon" className="bg-gray-800 text-white border-gray-600 hover:bg-gray-700"><ZoomOut className="h-4 w-4" /></Button>
        <Button onClick={(e) => { e.stopPropagation(); resetTransform(); }} variant="outline" size="icon" className="bg-gray-800 text-white border-gray-600 hover:bg-gray-700"><RotateCcw className="h-4 w-4" /></Button>
        <Button onClick={onClose} variant="ghost" size="icon" className="text-white hover:bg-gray-700"><X className="h-5 w-5" /></Button>
      </div>
      <div className="relative overflow-hidden" onClick={(e) => e.stopPropagation()} onWheel={handleWheel}>
        <img src={src} alt="Bill" className="max-w-full max-h-[90vh] object-contain rounded-lg transition-transform duration-100" style={{ transform: `scale(${scale}) translate(${position.x}px, ${position.y}px)`, cursor: isDragging ? 'grabbing' : 'grab' }} onMouseDown={handleMouseDown} />
      </div>
    </div>
  );
};

export function ServiceDetailsModal({ service, onClose, onStatusUpdate }: ServiceDetailsModalProps) {
  const { user } = useAuth(); // **NEW**: Get user role
  const [selectedStatus, setSelectedStatus] = useState<ServiceStatus>(service.status)
  const [showImageViewer, setShowImageViewer] = useState(false)
  const [showDetailsModal, setShowDetailsModal] = useState(false)
  const [editingStatusUpdate, setEditingStatusUpdate] = useState<StatusUpdate | null>(null);

  const currentStatusInfo = statusOptions.find((s) => s.value === service.status)
  const companyId = service.servicedProducts?.[0]?.companyId || null;

  // **NEW**: Check if the request is locked for the current user
  const isLocked = terminalStatuses.includes(service.status) && user?.role !== 'firmAdmin';

  const sortedStatusUpdates = useMemo(() => {
    return [...service.statusUpdates].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [service.statusUpdates]);

  return (
    <>
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
        <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700">
          <CardHeader>
            <div className="flex justify-between items-center">
              <div>
                <CardTitle className="text-white text-xl">Service Request Details</CardTitle>
                <CardDescription className="text-gray-400">RMA Code: {service.rmaCode}</CardDescription>
              </div>
              <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="bg-gray-700 p-4 rounded-lg">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-medium text-white">Current Status</h3>
                <Badge className={`${currentStatusInfo?.color} text-white`}>{currentStatusInfo?.label}</Badge>
              </div>
              {/* **MODIFIED**: Status update controls are now disabled if locked */}
              <div className="flex items-center gap-4">
                <div className="flex-1">
                  <Select value={selectedStatus} onValueChange={(value: ServiceStatus) => setSelectedStatus(value)} disabled={isLocked}>
                    <SelectTrigger className="bg-gray-600 border-gray-500 text-white disabled:opacity-70 disabled:cursor-not-allowed"><SelectValue /></SelectTrigger>
                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                      {statusOptions.map((status) => (<SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>))}
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={() => setShowDetailsModal(true)} className="bg-red-600 hover:bg-red-700" disabled={isLocked || selectedStatus === service.status}>Update Status</Button>
              </div>
              {isLocked && <p className="text-xs text-yellow-400 mt-2">This request is locked. Only a Firm Admin can make further changes.</p>}
            </div>

            {/* ... rest of the modal content remains the same ... */}
            <div>
              <h3 className="text-lg font-medium text-white mb-4">Requester Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-gray-300">
                    {service.requesterType === 'dealer' ? <Building className="h-4 w-4 text-red-500" /> : <User className="h-4 w-4 text-red-500" />}
                    <div><p className="text-sm text-gray-400">{service.requesterType === 'dealer' ? 'Dealer Name' : 'Customer Name'}</p><p className="font-medium">{service.requesterInfo.name}</p></div>
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-gray-300"><Phone className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Phone</p><p className="font-medium">{service.requesterInfo.phone}</p></div></div>
                </div>
                <div className="space-y-3 md:col-span-2">
                  <div className="flex items-start gap-2 text-gray-300"><MapPin className="h-4 w-4 text-red-500 mt-1" /><div><p className="text-sm text-gray-400">Address</p><p className="font-medium">{service.requesterInfo.address}</p></div></div>
                </div>
              </div>
            </div>
            <Separator className="bg-gray-600" />

            <div>
              <h3 className="text-lg font-medium text-white mb-4">Products Serviced</h3>
              <div className="space-y-4">
                {service.servicedProducts.map((product, index) => (
                  <div key={index} className="bg-gray-700/50 p-4 rounded-lg border border-gray-600">
                    <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                    <p className="text-sm text-gray-400 mb-3">{product.companyName}</p>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                      <div><p className="text-gray-400">Quantity</p><p className="font-medium text-white">{product.quantity}</p></div>
                      <div><p className="text-gray-400">Purchase Date</p><p className="font-medium text-white">{new Date(product.purchaseDate).toLocaleDateString()}</p></div>
                      <div><p className="text-gray-400">Warranty</p><Badge variant={product.inWarranty ? "default" : "secondary"}>{product.inWarranty ? "In Warranty" : "Out of Warranty"}</Badge></div>
                    </div>
                    <div className="mt-3"><p className="text-gray-400 text-sm">Serial Numbers</p>
                      <div className="flex flex-wrap gap-2 mt-1">
                        {product.serialNumbers.map(sn => <Badge key={sn} variant="outline" className="text-gray-300 border-gray-500">{sn}</Badge>)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <Separator className="bg-gray-600" />

            <div>
              <h3 className="text-lg font-medium text-white mb-4">Problem Description</h3>
              <div className="bg-gray-700 p-4 rounded-lg"><div className="flex items-start gap-2"><AlertCircle className="h-4 w-4 text-red-500 mt-1 flex-shrink-0" /><p className="text-gray-300 leading-relaxed">{service.problemDescription}</p></div></div>
            </div>

            {(service.billImage || service.billReferenceNo) && (
              <><Separator className="bg-gray-600" /><div><h3 className="text-lg font-medium text-white mb-4">Attachments & References</h3><div className="bg-gray-700 p-4 rounded-lg space-y-4">{service.billReferenceNo && (<div className="flex items-center gap-2 text-gray-300"><FileText className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Bill Reference No.</p><p className="font-medium">{service.billReferenceNo}</p></div></div>)}{service.billImage && (<Button variant="outline" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent w-full" onClick={() => setShowImageViewer(true)}><FileImage className="h-4 w-4 mr-2" />View Uploaded Bill</Button>)}</div></div></>
            )}

            {(service.estimatedCost != null || service.finalCost != null) && (
              <><Separator className="bg-gray-600" /><div><h3 className="text-lg font-medium text-white mb-4">Cost Information</h3><div className="bg-red-900/20 border border-red-600 p-4 rounded-lg"><div className="flex items-center gap-2 mb-2"><DollarSign className="h-5 w-5 text-red-400" /><h4 className="text-red-400 font-medium">Service Cost</h4></div>{service.finalCost != null ? (<div><p className="text-sm text-gray-400">Final Billed Amount</p><div className="text-2xl font-bold text-green-400">₹{service.finalCost}</div></div>) : (<div><p className="text-sm text-gray-400">Estimated Service Charge</p><div className="text-2xl font-bold text-red-400">₹{service.estimatedCost}</div></div>)}</div></div></>
            )}

            <Separator className="bg-gray-600" />
            <div>
              <h3 className="text-lg font-medium text-white mb-4 flex items-center"><History className="h-5 w-5 mr-2 text-red-500" />Timeline</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center gap-2"><User className="h-4 w-4 text-red-500 flex-shrink-0" /><div><p className="text-sm text-gray-400">Created By</p><p className="font-medium text-white">{service.createdBy}</p><p className="text-xs text-gray-500">{new Date(service.createdAt).toLocaleString()}</p></div></div>
                <div className="flex items-center gap-2"><Calendar className="h-4 w-4 text-red-500 flex-shrink-0" /><div><p className="text-sm text-gray-400">Last Updated</p><p className="font-medium text-white">{new Date(service.updatedAt).toLocaleString()}</p></div></div>
              </div>
            </div>

            <Separator className="bg-gray-600" />
            <div>
              <h3 className="text-lg font-medium text-white mb-4 flex items-center"><History className="h-5 w-5 mr-2 text-red-500" />Status History</h3>
              <div className="space-y-4">
                {sortedStatusUpdates.map((update, index) => {
                  const statusInfo = statusOptions.find(s => s.label.toLowerCase().replace(/ /g, '') === update.status.toLowerCase().replace(/ /g, ''))
                  const isInformationUpdate = update.status === 'informationUpdated';
                  return (
                    <div key={update.id || index} className="flex items-start gap-4">
                      <div className="flex flex-col items-center">
                        <div className={`w-8 h-8 rounded-full ${isInformationUpdate ? 'bg-gray-500' : (statusInfo?.color || 'bg-gray-500')} flex items-center justify-center text-white font-bold`}>{sortedStatusUpdates.length - index}</div>
                        {index < sortedStatusUpdates.length - 1 && <div className="w-0.5 h-12 bg-gray-600"></div>}
                      </div>
                      <div className="bg-gray-700 p-3 rounded-lg flex-1">
                        <div className="flex justify-between items-center">
                          <p className="font-semibold text-white">{isInformationUpdate ? "Information Updated" : (statusInfo?.label || update.status.replace(/([A-Z])/g, ' $1'))}</p>
                          <div className="flex items-center gap-2">
                            <p className="text-xs text-gray-400">{new Date(update.updatedAt).toLocaleString()}</p>
                            {!isInformationUpdate && update.id && (
                              <Button variant="ghost" size="icon" className="h-6 w-6 text-gray-400 hover:text-white hover:bg-gray-600" onClick={() => setEditingStatusUpdate(update)} title="Edit Status Details"><Pencil className="h-3 w-3" /></Button>
                            )}
                          </div>
                        </div>
                        <p className="text-sm text-gray-300 mt-1">Updated by: {update.updatedBy}</p>
                        <div className="text-xs text-gray-400 mt-2 space-y-1">
                          {update.details.changes ? (
                            Object.entries(update.details.changes).map(([key, value]: [string, any]) => {
                              if (Array.isArray(value)) {
                                return (
                                  <div key={key}>
                                    <strong className="capitalize text-gray-300">{key.replace(/([A-Z])/g, ' $1')}:</strong>
                                    <ul className="list-disc pl-5 text-gray-300">
                                      {value.map((change: string, i: number) => <li key={i}>{change}</li>)}
                                    </ul>
                                  </div>
                                );
                              }
                              return (
                                <p key={key}>
                                  <strong className="capitalize text-gray-300">{key.replace(/([A-Z])/g, ' $1')}: </strong>
                                  <span className="text-red-400 line-through"> {String(value.from)} </span>
                                  <span className="text-green-400"> {String(value.to)}</span>
                                </p>
                              );
                            })
                          ) : (
                            Object.entries(update.details).map(([key, value]) => {
                              if (key === 'from' || key === 'to') return null;
                              return <p key={key}><strong className="capitalize text-gray-300">{key.replace(/([A-Z])/g, ' $1')}:</strong> {String(value)}</p>
                            })
                          )}
                        </div>
                        {update.editedBy && update.editedAt && (<p className="text-xs text-yellow-400 mt-2 pt-2 border-t border-gray-600 italic">Edited by {update.editedBy} on {new Date(update.editedAt).toLocaleString()}</p>)}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      {showImageViewer && service.billImage && (<ImageViewer src={service.billImage} onClose={() => setShowImageViewer(false)} />)}
      {showDetailsModal && (
        <StatusUpdateDetailsModal companyId={companyId} serviceId={service.id} newStatus={selectedStatus} onClose={() => setShowDetailsModal(false)}
          onSubmit={() => {
            setShowDetailsModal(false);
            onStatusUpdate();
          }}
        />
      )}
      {editingStatusUpdate && (
        <EditStatusUpdateModal companyId={companyId} serviceId={service.id} statusUpdate={editingStatusUpdate} onClose={() => setEditingStatusUpdate(null)}
          onSubmit={() => {
            setEditingStatusUpdate(null);
            onStatusUpdate();
          }}
        />
      )}
    </>
  )
}
