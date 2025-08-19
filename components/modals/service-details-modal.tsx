"use client"
import { useState, useMemo, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { X, Calendar, Phone, MapPin, AlertCircle, FileImage, ZoomIn, ZoomOut, RotateCcw, History, User, FileText, Pencil, Building, Printer } from "lucide-react"
import { StatusUpdateDetailsModal } from "./status-update-details-modal"
import { EditStatusUpdateModal } from "./edit-status-update-modal"
import { useAuth } from "@/components/auth-provider"
import jsPDF from "jspdf"
import autoTable from 'jspdf-autotable'
import JsBarcode from 'jsbarcode'

// --- Interfaces (Updated) ---
interface FirmDetails {
  name: string;
  address: string;
  email: string;
  type: string;
  phone: string;
}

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

interface ServicedItem {
  serialNumber: string;
  problemDescription: string;
  purchaseDate: string;
  inWarranty: boolean;
  serviceCharge: number;
}

interface ServicedProduct {
  productId: string;
  productName: string;
  model: string;
  companyId: string;
  companyName: string;
  quantity: number;
  items: ServicedItem[];
}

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
  // --- CHANGE: Add overallServiceCharge to the interface ---
  overallServiceCharge?: number;
}

interface ServiceDetailsModalProps {
  service: ServiceRequest
  onClose: () => void
  onStatusUpdate: () => void
  firmDetails: FirmDetails | null
}

const statusOptions: { value: ServiceStatus, label: string, color: string }[] = [
  { value: "in_for_service", label: "In for Service", color: "bg-blue-600" },
  { value: "gone_for_service", label: "Gone for Service", color: "bg-yellow-600" },
  { value: "in_house_repair", label: "In House Repair", color: "bg-purple-600" },
  { value: "same_day_replacement", label: "Same Day Replacement", color: "bg-green-600" },
  { value: "back_from_service", label: "Back from Service", color: "bg-emerald-600" },
  { value: "rejected_for_service", label: "Rejected for Service", color: "bg-red-600" },
  { value: "closed", label: "Closed", color: "bg-gray-500" },
];

const ImageViewer = ({ src, onClose }: { src: string, onClose: () => void }) => {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [startDrag, setStartDrag] = useState({ x: 0, y: 0 });
  const handleWheel = (e: React.WheelEvent) => { e.preventDefault(); const newScale = scale + (e.deltaY > 0 ? -0.1 : 0.1); setScale(Math.min(Math.max(0.5, newScale), 5)); };
  const handleMouseDown = (e: React.MouseEvent) => { e.preventDefault(); setIsDragging(true); setStartDrag({ x: e.clientX - position.x, y: e.clientY - position.y }); };
  const handleMouseMove = (e: React.MouseEvent) => { if (!isDragging) return; setPosition({ x: e.clientX - startDrag.x, y: e.clientY - startDrag.y }); };
  useEffect(() => { const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { onClose(); } }; document.addEventListener('keydown', handleKeyDown); return () => { document.removeEventListener('keydown', handleKeyDown); }; }, [onClose]);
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
      <div className="relative overflow-hidden" onClick={(e) => e.stopPropagation()} onWheel={handleWheel}><img src={src} alt="Bill" className="max-w-full max-h-[90vh] object-contain rounded-lg transition-transform duration-100" style={{ transform: `scale(${scale}) translate(${position.x}px, ${position.y}px)`, cursor: isDragging ? 'grabbing' : 'grab' }} onMouseDown={handleMouseDown} /></div>
    </div>
  );
};

export function ServiceDetailsModal({ service, onClose, onStatusUpdate, firmDetails }: ServiceDetailsModalProps) {
  const { user } = useAuth();
  const [selectedStatus, setSelectedStatus] = useState<ServiceStatus>(service.status)
  const [showImageViewer, setShowImageViewer] = useState(false)
  const [showDetailsModal, setShowDetailsModal] = useState(false)
  const [editingStatusUpdate, setEditingStatusUpdate] = useState<StatusUpdate | null>(null);

  const currentStatusInfo = statusOptions.find((s) => s.value === service.status)
  const companyId = service.servicedProducts?.[0]?.companyId || null;

  const sortedStatusUpdates = useMemo(() => {
    if (!service.statusUpdates) return [];
    return [...service.statusUpdates].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [service.statusUpdates]);

  const generateDeliveryChallanPDF = (update: StatusUpdate) => {
    if (!firmDetails) {
      console.error("Firm details not available for PDF generation.");
      return;
    }

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const statusInfo = statusOptions.find(s => s.value === update.status);
    let currentY = 20;

    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text(firmDetails.name, pageWidth / 2, currentY, { align: 'center' });
    currentY += 8;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    const addressLines = doc.splitTextToSize(firmDetails.address, pageWidth - 40);
    doc.text(addressLines, pageWidth / 2, currentY, { align: 'center' });
    currentY += (addressLines.length * 5);

    doc.text(`Email: ${firmDetails.email} | Phone: ${firmDetails.phone}`, pageWidth / 2, currentY, { align: 'center' });
    currentY += 5;
    doc.setLineWidth(0.5);
    doc.line(14, currentY, pageWidth - 14, currentY);
    currentY += 10;

    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text("Delivery Challan", pageWidth / 2, currentY, { align: 'center' });
    currentY += 10;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(`RMA Code: ${service.rmaCode}`, 14, currentY);
    doc.text(`Date: ${new Date(update.updatedAt).toLocaleString()}`, pageWidth - 14, currentY, { align: 'right' });
    currentY += 5;

    autoTable(doc, {
      startY: currentY,
      head: [['Customer Details', 'Product Details']],
      body: [[
        `Name: ${service.requesterInfo.name}\nPhone: ${service.requesterInfo.phone}\nAddress: ${service.requesterInfo.address}`,
        service.servicedProducts.map(p =>
          `${p.productName} - ${p.model}\nSN: ${p.items.map(i => i.serialNumber).join(', ')}`
        ).join('\n\n')
      ]],
      theme: 'grid',
      headStyles: {
        fillColor: [85, 85, 85],
        textColor: [255, 255, 255],
      },
      styles: {
        lineColor: [0, 0, 0],
        lineWidth: 0.2,
      }
    });

    let finalY = (doc as any).lastAutoTable.finalY + 15;

    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(`Final Status: ${statusInfo?.label || update.status}`, 14, finalY);
    finalY += 10;

    const createDynamicRows = (details: Record<string, any>) => {
      const ignoredKeys = ['from', 'to', 'notes'];
      let total = 0;
      const rows = Object.entries(details)
        .filter(([key]) => !ignoredKeys.includes(key))
        .map(([key, value]) => {
          const formattedKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
          if (key === 'partsAndServices' && Array.isArray(value)) {
            const partsText = value.map(p => `${p.name}: Rs. ${p.cost}`).join('\n');
            return ['Parts / Services', partsText];
          }
          if (key === 'replacements' && Array.isArray(value)) {
            const replacementText = value.map(r => `Old: ${r.oldSerial} -> New: ${r.newSerial}`).join('\n');
            return ['Replacements', replacementText];
          }
          if (key === 'totalAmount') {
            total = Number(value);
            return null;
          }
          return [formattedKey, String(value)];
        }).filter(Boolean) as (string | number)[][];

      if (total > 0) {
        rows.push(['Total Amount', `Rs. ${total.toFixed(2)}`]);
      }
      return rows;
    };

    const tableBody = createDynamicRows(update.details);

    if (tableBody.length > 0) {
      autoTable(doc, {
        startY: finalY,
        head: [['Description', 'Details']],
        body: tableBody,
        theme: 'grid',
        headStyles: {
          fillColor: [85, 85, 85],
          textColor: [255, 255, 255],
        },
        styles: {
          lineColor: [0, 0, 0],
          lineWidth: 0.2,
        }
      });
      finalY = (doc as any).lastAutoTable.finalY + 20;
    } else {
      finalY += 10;
    }

    doc.setFontSize(10);
    doc.text("Received the above mentioned product(s) in good condition.", 14, finalY);
    doc.text("Customer Signature:", 14, finalY + 20);
    doc.line(50, finalY + 20, pageWidth - 14, finalY + 20);

    doc.output('dataurlnewwindow');
  };

  return (
    <>
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
        <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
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
              <div className="flex items-center gap-4">
                <div className="flex-1">
                  <Select value={selectedStatus} onValueChange={(value: ServiceStatus) => setSelectedStatus(value)} >
                    <SelectTrigger className="bg-gray-600 border-gray-500 text-white"><SelectValue /></SelectTrigger>
                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                      {statusOptions.map((status) => (<SelectItem key={status.value} value={status.value}>{status.label}</SelectItem>))}
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={() => setShowDetailsModal(true)} className="bg-red-600 hover:bg-red-700" disabled={selectedStatus === service.status}>Update Status</Button>
              </div>
            </div>

            <div>
              <h3 className="text-lg font-medium text-white mb-4">Requester Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center gap-2 text-gray-300">
                  {service.requesterInfo.type === 'dealer' ? <Building className="h-4 w-4 text-red-500" /> : <User className="h-4 w-4 text-red-500" />}
                  <div><p className="text-sm text-gray-400">{service.requesterInfo.type === 'dealer' ? 'Dealer Name' : 'Customer Name'}</p><p className="font-medium">{service.requesterInfo.name}</p></div>
                </div>
                <div className="flex items-center gap-2 text-gray-300"><Phone className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Phone</p><p className="font-medium">{service.requesterInfo.phone}</p></div></div>
                <div className="flex items-start gap-2 text-gray-300 md:col-span-2"><MapPin className="h-4 w-4 text-red-500 mt-1" /><div><p className="text-sm text-gray-400">Address</p><p className="font-medium">{service.requesterInfo.address}</p></div></div>
              </div>
            </div>
            <Separator className="bg-gray-600" />

            <div>
              <h3 className="text-lg font-medium text-white mb-4">Products Serviced</h3>
              <div className="space-y-4">
                {service.servicedProducts.map((product, index) => (
                  <div key={index} className="bg-gray-700/50 p-4 rounded-lg border border-gray-600">
                    <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                    <p className="text-sm text-gray-400 mb-3">{product.companyName} (Qty: {product.quantity})</p>

                    {product.items.map((item, itemIndex) => (
                      <div key={itemIndex} className="space-y-2 border-t border-gray-600 pt-3 mt-3">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-x-4 gap-y-2 text-sm">
                          <div>
                            <p className="text-gray-400">Serial Number</p>
                            <Badge variant="outline" className="text-gray-300 border-gray-500">{item.serialNumber || 'N/A'}</Badge>
                          </div>
                          <div>
                            <p className="text-gray-400">Purchase Date</p>
                            <p className="font-medium text-white">{item.purchaseDate ? new Date(item.purchaseDate).toLocaleDateString() : 'N/A'}</p>
                          </div>
                          <div>
                            <p className="text-gray-400">Warranty</p>
                            <Badge variant={item.inWarranty ? "default" : "secondary"}>{item.inWarranty ? "In Warranty" : "Out of Warranty"}</Badge>
                          </div>
                        </div>
                        <div className="flex items-start gap-2 text-gray-300 leading-relaxed pt-2">
                          <AlertCircle className="h-4 w-4 text-red-500 mt-1 flex-shrink-0" />
                          <p>{item.problemDescription || 'No description provided.'}</p>
                        </div>
                        {item.serviceCharge > 0 && (
                          <div className="flex items-center gap-2 text-yellow-400 pt-2">
                            <p className="font-semibold">Item Service Charge: Rs. {item.serviceCharge.toFixed(2)}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {(service.billImage || service.billReferenceNo || service.overallServiceCharge) && (
              <><Separator className="bg-gray-600" /><div><h3 className="text-lg font-medium text-white mb-4">Attachments & Charges</h3><div className="bg-gray-700 p-4 rounded-lg space-y-4">{service.billReferenceNo && (<div className="flex items-center gap-2 text-gray-300"><FileText className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Bill Reference No.</p><p className="font-medium">{service.billReferenceNo}</p></div></div>)}
                {/* --- CHANGE: Display the overall service charge --- */}
                {service.overallServiceCharge && service.overallServiceCharge > 0 && (<div className="flex items-center gap-2 text-gray-300"><FileText className="h-4 w-4 text-red-500" /><div><p className="text-sm text-gray-400">Overall Service Charge</p><p className="font-medium">Rs. {service.overallServiceCharge.toFixed(2)}</p></div></div>)}
                {service.billImage && (<Button variant="outline" className="border-gray-600 text-white hover:bg-gray-600 bg-transparent w-full" onClick={() => setShowImageViewer(true)}><FileImage className="h-4 w-4 mr-2" />View Uploaded Bill</Button>)}</div></div></>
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
                  const statusInfo = statusOptions.find(s => s.value === update.status);
                  const isInformationUpdate = update.status === 'informationUpdated';
                  const isPrintable = ['closed', 'same_day_replacement', 'rejected_for_service'].includes(update.status);

                  return (
                    <div key={update.id || index} className="flex items-start gap-4">
                      <div className="flex flex-col items-center">
                        <div className={`w-8 h-8 rounded-full ${isInformationUpdate ? 'bg-gray-500' : (statusInfo?.color || 'bg-gray-500')} flex items-center justify-center text-white font-bold`}>{sortedStatusUpdates.length - index}</div>
                        {index < sortedStatusUpdates.length - 1 && <div className="w-0.5 h-12 bg-gray-600"></div>}
                      </div>
                      <div className="bg-gray-700 p-3 rounded-lg flex-1">
                        <div className="flex justify-between items-center">
                          <p className="font-semibold text-white">{isInformationUpdate ? "Information Updated" : (statusInfo?.label || update.status)}</p>
                          <div className="flex items-center gap-2">
                            <p className="text-xs text-gray-400">{new Date(update.updatedAt).toLocaleString()}</p>
                            {!isInformationUpdate && update.id && (
                              <Button variant="ghost" size="icon" className="h-6 w-6 text-gray-400 hover:text-white hover:bg-gray-600" onClick={() => setEditingStatusUpdate(update)} title="Edit Status Details"><Pencil className="h-3 w-3" /></Button>
                            )}
                            {isPrintable && (
                              <Button variant="ghost" size="icon" className="h-6 w-6 text-gray-400 hover:text-white hover:bg-gray-600" onClick={() => generateDeliveryChallanPDF(update)} title="Print Delivery Challan"><Printer className="h-3 w-3" /></Button>
                            )}
                          </div>
                        </div>
                        <p className="text-sm text-gray-300 mt-1">Updated by: {update.updatedBy}</p>
                        <div className="text-xs text-gray-400 mt-2 space-y-1">
                          {update.details.changes ? (
                            Object.values(update.details.changes).map((value: any, i: number) => {
                              if (value.name === 'Serviced Products' && Array.isArray(value.changes)) {
                                return (
                                  <div key={i}>
                                    <strong className="text-gray-300">{value.name}:</strong>
                                    <ul className="list-disc pl-5 text-gray-300">
                                      {value.changes.map((change: string, j: number) => <li key={j}>{change}</li>)}
                                    </ul>
                                  </div>
                                );
                              }
                              return (
                                <p key={i}>
                                  <strong className="text-gray-300">{value.name}: </strong>
                                  <span className="text-red-400 line-through"> {String(value.from)} </span> →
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
        <StatusUpdateDetailsModal serviceId={service.id} newStatus={selectedStatus} onClose={() => setShowDetailsModal(false)} companyId={companyId}
          onSubmit={() => { setShowDetailsModal(false); onStatusUpdate(); }}
        />
      )}
      {editingStatusUpdate && (
        <EditStatusUpdateModal companyId={companyId} serviceId={service.id} statusUpdate={editingStatusUpdate} onClose={() => setEditingStatusUpdate(null)}
          onSubmit={() => { setEditingStatusUpdate(null); onStatusUpdate(); }}
        />
      )}
    </>
  )
}