"use client"

import type React from "react"
import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X, Upload, CheckCircle, Trash2 } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"
import { ProductForm } from "@/components/modals/product-form" // **FIXED**: Corrected import path

// Interfaces
interface Product { id: string; name: string; model: string; companyId: string; companyName: string; serviceCharge: number; warranty: number; }
interface Company { id: string; name: string; }
interface ServicedProduct { clientId: string; productId: string; productName: string; model: string; companyId: string; companyName: string; serviceCharge: number; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean; }
interface Dealer { id: string; name: string; email: string; phone: string; address: string; }

interface CreateServiceRequestModalProps {
  onClose: () => void
  onSubmit: () => void
}

export function CreateServiceRequestModal({ onClose, onSubmit }: CreateServiceRequestModalProps) {
  const { user } = useAuth()
  const { toast } = useToast()

  const [firmType, setFirmType] = useState<string | null>(null);
  const [allProducts, setAllProducts] = useState<Product[]>([])
  const [allCompanies, setAllCompanies] = useState<Company[]>([])
  const [allDealers, setAllDealers] = useState<Dealer[]>([])
  const [requesterType, setRequesterType] = useState<'customer' | 'dealer'>('customer');

  const [customerInfo, setCustomerInfo] = useState({ name: "", phone: "", email: "", address: "" });
  const [selectedDealerId, setSelectedDealerId] = useState<string>("");
  const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);
  const [problemDescription, setProblemDescription] = useState("");
  const [billReferenceNo, setBillReferenceNo] = useState("");
  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);

  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)

  const fetchData = async () => {
    if (user?.firmId) {
      try {
        const [firmRes, productsRes, companiesRes] = await Promise.all([
          fetch(`/api/firms/${user.firmId}`),
          fetch(`/api/firm-admin/products`),
          fetch(`/api/firm-admin/companies`)
        ]);

        if (firmRes.ok) {
          const firmData = await firmRes.json();
          setFirmType(firmData.type);
          if (firmData.type === 'distributor') {
            const dealersRes = await fetch(`/api/firm-admin/dealers`);
            if (dealersRes.ok) setAllDealers(await dealersRes.json());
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

  const handleDealerSelect = (dealerId: string) => {
    setSelectedDealerId(dealerId);
    const selectedDealer = allDealers.find(d => d.id === dealerId);
    if (selectedDealer) {
      setCustomerInfo({
        name: selectedDealer.name, phone: selectedDealer.phone,
        email: selectedDealer.email, address: selectedDealer.address,
      });
    }
  };

  const handleAddProductToList = (newProduct: Omit<ServicedProduct, 'clientId'>) => {
    setServicedProducts(prev => [...prev, { ...newProduct, clientId: `product-${Date.now()}` }]);
  };

  const handleRemoveProduct = (clientId: string) => {
    setServicedProducts(prev => prev.filter(p => p.clientId !== clientId));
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
        setBillImageUrl(result.dataUri);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    const finalRequesterType = firmType === 'dealer' ? 'dealer' : requesterType;
    const dealerIdForRequest = firmType === 'dealer' ? user?.id : selectedDealerId;

    const requestData = {
      requesterType: finalRequesterType,
      requesterInfo: finalRequesterType === 'customer'
        ? customerInfo
        : { ...customerInfo, dealerId: dealerIdForRequest },
      servicedProducts: servicedProducts.map(({ clientId, ...rest }) => rest),
      problemDescription,
      billReferenceNo,
      billImageUrl,
      estimatedCost: totalEstimatedCost > 0 ? totalEstimatedCost : null,
    };

    // Validation...

    try {
      const response = await fetch("/api/employee/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestData),
      })
      const result = await response.json();
      if (response.ok) {
        onSubmit()
        toast({ title: "Service Request Created", description: `Request created with RMA code: ${result.rmaCode}` })
      } else {
        throw new Error(result.error || "Failed to create service request")
      }
    } catch (error: any) {
      toast({ title: "Error", description: error.message || "Please try again.", variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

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
              {firmType === 'distributor' && (
                <RadioGroup value={requesterType} onValueChange={(v) => setRequesterType(v as any)} className="flex gap-4">
                  <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1" /><Label htmlFor="r1" className="text-white">Customer</Label></div>
                  <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2" /><Label htmlFor="r2" className="text-white">Dealer</Label></div>
                </RadioGroup>
              )}
              {requesterType === 'dealer' && firmType === 'distributor' && (
                <div className="space-y-2 pb-4">
                  <Label htmlFor="dealerId" className="text-white">Select Dealer *</Label>
                  <Combobox
                    value={selectedDealerId}
                    onChange={handleDealerSelect}
                    options={allDealers.map(d => ({ value: d.id, label: d.name }))}
                    placeholder="Search and select a dealer to auto-fill details"
                    emptyText="No dealers found."
                  />
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="customerName" className="text-white">Name *</Label><Input id="customerName" value={customerInfo.name} onChange={(e) => setCustomerInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                <div className="space-y-2"><Label htmlFor="phone" className="text-white">Phone *</Label><Input id="phone" value={customerInfo.phone} onChange={(e) => setCustomerInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required /></div>
                <div className="space-y-2"><Label htmlFor="email" className="text-white">Email (Optional)</Label><Input id="email" type="email" value={customerInfo.email} onChange={(e) => setCustomerInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" /></div>
                <div className="space-y-2 md:col-span-2"><Label htmlFor="address" className="text-white">Address *</Label><Textarea id="address" value={customerInfo.address} onChange={(e) => setCustomerInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} required /></div>
              </div>
            </div>

            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Products for Service</h3>
              {servicedProducts.map((product) => (
                <div key={product.clientId} className="bg-gray-700/50 p-3 rounded-lg border border-gray-600">
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                      <p className="text-sm text-gray-400">{product.companyName}</p>
                    </div>
                    <Button type="button" variant="ghost" size="icon" className="text-red-500 hover:bg-red-900/50" onClick={() => handleRemoveProduct(product.clientId)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </div>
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
                <div className="space-y-2"><Label htmlFor="billReferenceNo" className="text-white">Bill Reference No. (Optional)</Label><Input id="billReferenceNo" value={billReferenceNo} onChange={(e) => setBillReferenceNo(e.target.value)} className="bg-gray-700 border-gray-600 text-white" /></div>
                <div className="space-y-2"><Label className="text-white">Upload Bill (Optional)</Label><div className="flex items-center space-x-2"><Label htmlFor="billImage" className="flex-1 cursor-pointer"><div className="flex items-center justify-center w-full px-3 py-2 text-sm text-gray-300 bg-gray-700 border border-gray-600 rounded-md hover:bg-gray-600">{uploading ? "Uploading..." : (fileName ? <CheckCircle className="h-4 w-4 mr-2 text-green-400" /> : <Upload className="h-4 w-4 mr-2" />)}{uploading ? "Please wait..." : (fileName || "Choose a file")}</div></Label><Input id="billImage" type="file" accept="image/*" onChange={handleFileChange} className="hidden" /></div></div>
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
