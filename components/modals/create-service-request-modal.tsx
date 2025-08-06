"use client"

import type React from "react"
import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X, Upload, CheckCircle, Trash2, Printer } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"
import { ProductForm } from "@/components/modals/product-form"
import { ServicedProductCard } from "@/components/modals/serviced-product-card"
import jsPDF from "jspdf"
import autoTable from 'jspdf-autotable'
import JsBarcode from 'jsbarcode'

// Interfaces
interface Product { id: string; name: string; model: string; companyId: string; companyName: string; serviceCharge: number; warranty: number; }
interface Company { id: string; name: string; }
interface ServicedProduct { clientId: string; productId: string; productName: string; model: string; companyId: string; companyName: string; serviceCharge: number; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean; }
interface Contact { _id: string; name: string; phone: string; email: string; address: string; type: 'customer' | 'dealer'; }
interface FirmDetails { name: string; address: string; email: string; type: string; phone: string; }

interface CreateServiceRequestModalProps {
  onClose: () => void
  onSubmit: () => void
}

export function CreateServiceRequestModal({ onClose, onSubmit }: CreateServiceRequestModalProps) {
  const { user } = useAuth()
  const { toast } = useToast()

  const [firmDetails, setFirmDetails] = useState<FirmDetails | null>(null);
  const [allProducts, setAllProducts] = useState<Product[]>([])
  const [allCompanies, setAllCompanies] = useState<Company[]>([])
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [allDealers, setAllDealers] = useState<Contact[]>([]);
  const [requesterType, setRequesterType] = useState<'customer' | 'dealer'>('customer');

  const [contactInfo, setContactInfo] = useState({ name: "", phone: "", email: "", address: "" });
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [isCreatingNewContact, setIsCreatingNewContact] = useState(false);

  const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);
  const [problemDescription, setProblemDescription] = useState("");
  const [billReferenceNo, setBillReferenceNo] = useState("");
  const [customerReference, setCustomerReference] = useState(""); // **NEW**: State for customer reference
  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);

  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)

  const fetchData = async () => {
    if (user?.firmId) {
      try {
        const [firmRes, productsRes, companiesRes, contactsRes] = await Promise.all([
          fetch(`/api/firms/${user.firmId}`),
          fetch(`/api/firm-admin/products`),
          fetch(`/api/firm-admin/companies`),
          fetch(`/api/firm-admin/contacts`)
        ]);

        const fetchedContacts: Contact[] = contactsRes.ok ? await contactsRes.json() : [];
        setAllContacts(fetchedContacts);

        if (firmRes.ok) {
          const firmData = await firmRes.json();
          setFirmDetails(firmData);
          if (firmData.type === 'distributor') {
            setAllDealers(fetchedContacts.filter(c => c.type === 'dealer'));
          }
        }
        if (productsRes.ok) setAllProducts(await productsRes.json());
        if (companiesRes.ok) setAllCompanies(await companiesRes.json());

      } catch (error) {
        console.error("Error fetching initial data:", error);
      }
    }
  };

  useEffect(() => {
    fetchData();
  }, [user]);

  const contactOptions = useMemo(() => {
    const filteredContacts = allContacts.filter(c => {
      if (firmDetails?.type === 'dealer') return c.type === 'customer';
      return c.type === requesterType;
    });
    return filteredContacts.map(c => ({ value: c._id, label: `${c.name} - ${c.phone}` }));
  }, [allContacts, firmDetails, requesterType]);

  const handleContactSelect = (contactId: string) => {
    const contact = allContacts.find(c => c._id === contactId);
    if (contact) {
      setSelectedContact(contact);
      setContactInfo({ name: contact.name, phone: contact.phone, email: contact.email, address: contact.address });
      setIsCreatingNewContact(false);
    }
  };

  const handleContactCreate = (inputValue: string) => {
    setIsCreatingNewContact(true);
    setSelectedContact(null);
    const parts = inputValue.split(/[-–—\s]+/);
    if (parts.length > 1 && /\d/.test(parts[parts.length - 1])) {
      setContactInfo({ name: parts.slice(0, -1).join(' '), phone: parts[parts.length - 1], email: "", address: "" });
    } else {
      setContactInfo({ name: inputValue, phone: "", email: "", address: "" });
    }
  };

  const handleAddProductToList = (newProduct: Omit<ServicedProduct, 'clientId'>) => {
    setServicedProducts(prev => [...prev, { ...newProduct, clientId: `product-${Date.now()}` }]);
  };

  const handleRemoveProduct = (clientId: string) => {
    setServicedProducts(prev => prev.filter(p => p.clientId !== clientId));
  };

  const handleUpdateProductInList = (clientId: string, updatedProduct: ServicedProduct) => {
    setServicedProducts(prev => prev.map(p => p.clientId === clientId ? updatedProduct : p));
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    setUploading(true);
    setFileName(file.name);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const response = await fetch("/api/upload", { method: "POST", body: formData });
      const result = await response.json();
      if (response.ok) {
        setBillImageUrl(result.fileUrl);
        toast({ title: "Success", description: "Bill image uploaded." });
      } else { throw new Error(result.error || "Upload failed"); }
    } catch (error: any) {
      setFileName(null);
      toast({ title: "Upload Error", description: error.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const totalEstimatedCost = useMemo(() => {
    return servicedProducts.reduce((total, product) => {
      if (!product.inWarranty) { return total + (product.serviceCharge * product.quantity); }
      return total;
    }, 0);
  }, [servicedProducts]);

  const generateAndUploadRMASlip = async (rmaCode: string, requester: Contact): Promise<string> => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text("Please return to:", 14, 15);
    doc.setFont('helvetica', 'normal');
    doc.text(firmDetails?.name || "Your Firm Name", 14, 20);
    doc.text(firmDetails?.address || "Your Firm Address, City, ZIP", 14, 25);
    doc.text(`Email: ${firmDetails?.email || 'your-email@example.com'}`, 14, 30);
    doc.text(`Phone: ${firmDetails?.phone || 'your-phone-number'}`, 14, 35);

    const canvas = document.createElement('canvas');
    JsBarcode(canvas, rmaCode, { height: 40, displayValue: false });
    const barcodeDataUrl = canvas.toDataURL('image/png');
    doc.addImage(barcodeDataUrl, 'PNG', pageWidth - 64, 15, 50, 20);
    doc.setFontSize(10);
    doc.text(`RMA#: ${rmaCode}`, pageWidth - 14, 40, { align: 'right' });

    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text("Return Material Authorization Form", pageWidth / 2, 55, { align: 'center' });

    autoTable(doc, {
      body: [
        ['Name', requester.name],
        ['Address', requester.address || 'N/A'],
        ['Email Address', requester.email || 'N/A'],
        ['Phone Number', requester.phone || 'N/A'],
      ],
      startY: 65,
      theme: 'grid',
      styles: { fontSize: 9 },
    });

    const productsY = (doc as any).lastAutoTable.finalY + 10;
    // **MODIFIED**: Added "Customer Reference#" to the table header
    autoTable(doc, {
      head: [['#', 'Model Name', 'Serial Number', 'Defect Description', 'Customer Reference#']],
      body: servicedProducts.map((p, i) => [
        i + 1,
        p.productName,
        p.serialNumbers.join(', '),
        problemDescription,
        customerReference // **NEW**: Added the reference to each product row
      ]),
      startY: productsY,
      theme: 'grid',
      headStyles: { fillColor: [41, 41, 41] },
    });

    const pdfBlob = doc.output('blob');
    const pdfFile = new File([pdfBlob], `RMA_${rmaCode}.pdf`, { type: 'application/pdf' });

    const formData = new FormData();
    formData.append("file", pdfFile);
    const uploadResponse = await fetch("/api/upload", { method: "POST", body: formData });
    const result = await uploadResponse.json();
    if (!uploadResponse.ok) {
      throw new Error(result.error || "Failed to upload RMA slip.");
    }

    return result.fileUrl;
  };


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      let finalRequesterInfo: Contact;

      if (isCreatingNewContact) {
        const res = await fetch('/api/firm-admin/contacts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...contactInfo, type: requesterType })
        });
        if (!res.ok) throw new Error('Failed to save new contact.');
        finalRequesterInfo = await res.json();
      } else if (selectedContact) {
        finalRequesterInfo = selectedContact;
      } else {
        throw new Error("Please select or create a requester.");
      }

      const finalRequesterType = firmDetails?.type === 'dealer' ? 'dealer' : requesterType;
      const dealerIdForRequest = finalRequesterType === 'dealer' ? finalRequesterInfo._id : null;

      const initialRequestData = {
        requesterType: finalRequesterType,
        requesterInfo: {
          name: finalRequesterInfo.name,
          phone: finalRequesterInfo.phone,
          email: finalRequesterInfo.email,
          address: finalRequesterInfo.address,
          dealerId: dealerIdForRequest,
        },
        servicedProducts: servicedProducts.map(({ clientId, ...rest }) => rest),
        problemDescription,
        billReferenceNo,
        customerReference, // **NEW**: Include customer reference in the payload
        billImageUrl,
        estimatedCost: totalEstimatedCost > 0 ? totalEstimatedCost : null,
      };

      const response = await fetch("/api/employee/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(initialRequestData),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Failed to create service request");
      }

      const { id: newServiceId, rmaCode: officialRmaCode } = result;

      const rmaSlipUrl = await generateAndUploadRMASlip(officialRmaCode, finalRequesterInfo);

      await fetch(`/api/employee/service-requests/${newServiceId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rmaSlipUrl: rmaSlipUrl }),
      });

      onSubmit();
      toast({
        title: "Service Request Created",
        description: `Request with RMA ${officialRmaCode} created.`,
        action: (
          <Button onClick={() => window.open(rmaSlipUrl, '_blank')}>
            <Printer className="h-4 w-4 mr-2" />
            View/Print RMA Slip
          </Button>
        )
      });

    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700">
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle className="text-white">Create Service Request</CardTitle>
            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Requester Information</h3>
              {firmDetails?.type === 'distributor' && (
                <RadioGroup value={requesterType} onValueChange={(v) => setRequesterType(v as any)} className="flex gap-4">
                  <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1" /><Label htmlFor="r1" className="text-white">Customer</Label></div>
                  <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2" /><Label htmlFor="r2" className="text-white">Dealer</Label></div>
                </RadioGroup>
              )}

              <Combobox
                value={selectedContact?._id || ""}
                onChange={handleContactSelect}
                onUnmatchedSubmit={handleContactCreate}
                options={contactOptions}
                placeholder={`Search for an existing ${requesterType}...`}
                emptyText={`No ${requesterType} found. Click to create new.`}
              />

              {(selectedContact || isCreatingNewContact) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
                  <div className="space-y-2"><Label htmlFor="customerName" className="text-white">Name *</Label><Input id="customerName" value={contactInfo.name} onChange={(e) => setContactInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required disabled={!!selectedContact} /></div>
                  <div className="space-y-2"><Label htmlFor="phone" className="text-white">Phone *</Label><Input id="phone" value={contactInfo.phone} onChange={(e) => setContactInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required disabled={!!selectedContact} /></div>
                  <div className="space-y-2"><Label htmlFor="email" className="text-white">Email</Label><Input id="email" type="email" value={contactInfo.email} onChange={(e) => setContactInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" disabled={!!selectedContact} /></div>
                  <div className="space-y-2 md:col-span-2"><Label htmlFor="address" className="text-white">Address</Label><Textarea id="address" value={contactInfo.address} onChange={(e) => setContactInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} disabled={!!selectedContact} /></div>
                </div>
              )}
            </div>

            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Products for Service</h3>
              {servicedProducts.map((product) => (
                <ServicedProductCard
                  key={product.clientId}
                  product={product}
                  onUpdate={handleUpdateProductInList}
                  onRemove={handleRemoveProduct}
                />
              ))}
              <ProductForm
                allProducts={allProducts}
                allCompanies={allCompanies}
                onProductAdd={handleAddProductToList}
                onDataRefresh={fetchData}
              />
            </div>

            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Issue & Bill Details</h3>
              <div className="space-y-2"><Label htmlFor="problem" className="text-white">Problem Description *</Label><Textarea id="problem" value={problemDescription} onChange={(e) => setProblemDescription(e.target.value)} className="bg-gray-700 border-gray-600 text-white" rows={3} placeholder="Describe the issue for all products..." required /></div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="billReferenceNo" className="text-white">Bill Reference No. (Optional)</Label>
                  <Input id="billReferenceNo" value={billReferenceNo} onChange={(e) => setBillReferenceNo(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                </div>
                {/* **NEW**: Added Customer Reference Input */}
                <div className="space-y-2">
                  <Label htmlFor="customerReference" className="text-white">Customer Reference # (Optional)</Label>
                  <Input id="customerReference" value={customerReference} onChange={(e) => setCustomerReference(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                </div>
                <div className="space-y-2 md:col-span-2"><Label className="text-white">Upload Bill (Optional)</Label><div className="flex items-center space-x-2"><Label htmlFor="billImage" className="flex-1 cursor-pointer"><div className="flex items-center justify-center w-full px-3 py-2 text-sm text-gray-300 bg-gray-700 border border-gray-600 rounded-md hover:bg-gray-600">{uploading ? "Uploading..." : (fileName ? <CheckCircle className="h-4 w-4 mr-2 text-green-400" /> : <Upload className="h-4 w-4 mr-2" />)}{uploading ? "Please wait..." : (fileName || "Choose a file")}</div></Label><Input id="billImage" type="file" accept="image/*" onChange={handleFileChange} className="hidden" /></div></div>
              </div>
              {totalEstimatedCost > 0 && (
                <div className="bg-red-900/20 border border-red-600 p-4 rounded-lg"><h4 className="text-red-400 font-medium mb-2">Out of Warranty Service</h4><p className="text-gray-300 text-sm">Total estimated service charge: <strong className="text-xl">{totalEstimatedCost.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}</strong></p></div>
              )}
            </div>

            <div className="flex justify-end space-x-4 pt-4">
              <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
              <Button type="submit" disabled={loading || uploading || servicedProducts.length === 0} className="bg-red-600 hover:bg-red-700">{loading ? "Creating..." : "Create Service Request"}</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
