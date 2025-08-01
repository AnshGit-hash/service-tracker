"use client"

import type React from "react"
import { useState, useEffect, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X, Upload, CheckCircle, Trash2 } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"

interface Product {
  id: string; name: string; model: string; companyId: string; companyName: string; serviceCharge: number;
}

interface ServicedProduct {
  clientId: string; productId: string; productName: string; model: string; companyId: string; companyName: string;
  serviceCharge: number; quantity: number; serialNumbers: string[]; purchaseDate: string; inWarranty: boolean;
}

interface Dealer {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
}

interface CreateServiceRequestModalProps {
  onClose: () => void
  onSubmit: () => void
}

export function CreateServiceRequestModal({ onClose, onSubmit }: CreateServiceRequestModalProps) {
  const { user } = useAuth()
  const { toast } = useToast()

  const [allProducts, setAllProducts] = useState<Product[]>([])
  const [allDealers, setAllDealers] = useState<Dealer[]>([])

  const [requesterType, setRequesterType] = useState<'customer' | 'dealer'>('customer');
  const [customerInfo, setCustomerInfo] = useState({ name: "", phone: "", email: "", address: "" });
  const [selectedDealerId, setSelectedDealerId] = useState<string>("");
  const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);
  const [problemDescription, setProblemDescription] = useState("");
  const [billReferenceNo, setBillReferenceNo] = useState("");
  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);

  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)
  const [comboboxKey, setComboboxKey] = useState(0);

  useEffect(() => {
    if (user?.firmId) {
      fetchProducts();
      fetchDealers();
    }
  }, [user])

  const fetchProducts = async () => {
    try {
      const response = await fetch(`/api/firm-admin/products`)
      if (response.ok) setAllProducts(await response.json())
    } catch (error) { console.error("Error fetching products:", error) }
  }

  const fetchDealers = async () => {
    try {
      const response = await fetch(`/api/firm-admin/dealers`);
      if (response.ok) setAllDealers(await response.json());
    } catch (error) {
      console.error("Error fetching dealers:", error);
    }
  }

  const handleDealerSelect = (dealerId: string) => {
    setSelectedDealerId(dealerId);
    if (!dealerId) {
      setCustomerInfo({ name: "", phone: "", email: "", address: "" });
      return;
    }
    const selectedDealer = allDealers.find(d => d.id === dealerId);
    if (selectedDealer) {
      setCustomerInfo({
        name: selectedDealer.name,
        phone: selectedDealer.phone,
        email: selectedDealer.email,
        address: selectedDealer.address,
      });
    }
  };

  const productOptions = useMemo(() => {
    const selectedProductIds = new Set(servicedProducts.map(p => p.productId));
    const companyFilteredProducts = selectedCompanyId
      ? allProducts.filter(p => p.companyId === selectedCompanyId)
      : allProducts;

    return companyFilteredProducts
      .filter(p => !selectedProductIds.has(p.id))
      .map(p => ({ value: p.id, label: `${p.name} - ${p.model} (${p.companyName})` }));
  }, [allProducts, servicedProducts, selectedCompanyId]);

  const handleAddProduct = (productId: string) => {
    const product = allProducts.find(p => p.id === productId);
    if (!product) return;
    if (!selectedCompanyId) { setSelectedCompanyId(product.companyId); }
    setServicedProducts(prev => [...prev, {
      clientId: `product-${Date.now()}-${Math.random()}`, productId: product.id, productName: product.name,
      model: product.model, companyId: product.companyId, companyName: product.companyName,
      serviceCharge: product.serviceCharge, quantity: 1, serialNumbers: [''], purchaseDate: '', inWarranty: true,
    }]);
    setComboboxKey(prev => prev + 1);
  };

  const handleProductUpdate = (clientId: string, field: keyof ServicedProduct, value: any) => {
    setServicedProducts(prevProducts =>
      prevProducts.map(p => {
        if (p.clientId === clientId) {
          const updatedProduct = { ...p };
          if (field === 'quantity') {
            const newQuantity = Math.max(0, Number(value) || 0);
            updatedProduct.quantity = newQuantity;
            const oldQuantity = updatedProduct.serialNumbers.length;
            if (newQuantity > oldQuantity) {
              updatedProduct.serialNumbers = [...updatedProduct.serialNumbers, ...Array(newQuantity - oldQuantity).fill('')];
            } else if (newQuantity < oldQuantity) {
              updatedProduct.serialNumbers = updatedProduct.serialNumbers.slice(0, newQuantity);
            }
          } else {
            (updatedProduct[field] as any) = value;
          }
          return updatedProduct;
        }
        return p;
      })
    );
  };

  const handleSerialNumberChange = (clientId: string, snIndex: number, value: string) => {
    setServicedProducts(prevProducts =>
      prevProducts.map(p => {
        if (p.clientId === clientId) {
          const updatedSerials = [...p.serialNumbers];
          updatedSerials[snIndex] = value;
          return { ...p, serialNumbers: updatedSerials };
        }
        return p;
      })
    );
  };

  const handleRemoveProduct = (clientId: string) => {
    const updatedProducts = servicedProducts.filter(p => p.clientId !== clientId);
    setServicedProducts(updatedProducts);
    if (updatedProducts.length === 0) { setSelectedCompanyId(null); }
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

    const requestData = {
      requesterType,
      requesterInfo: requesterType === 'customer'
        ? customerInfo
        : { ...customerInfo, dealerId: selectedDealerId },
      servicedProducts: servicedProducts.map(({ clientId, productName, model, companyId, companyName, serviceCharge, ...rest }) => rest),
      problemDescription,
      billReferenceNo,
      billImageUrl,
      estimatedCost: totalEstimatedCost > 0 ? totalEstimatedCost : null,
    };

    if ((requesterType === 'customer' && !customerInfo.name) || (requesterType === 'dealer' && !selectedDealerId)) {
      toast({ title: "Validation Error", description: "Please provide requester details.", variant: "destructive" });
      setLoading(false);
      return;
    }
    if (servicedProducts.length === 0) {
      toast({ title: "Validation Error", description: "Please add at least one product.", variant: "destructive" });
      setLoading(false);
      return;
    }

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
              <RadioGroup value={requesterType} onValueChange={(v) => setRequesterType(v as any)} className="flex gap-4">
                <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1" /><Label htmlFor="r1" className="text-white">Customer</Label></div>
                <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2" /><Label htmlFor="r2" className="text-white">Dealer</Label></div>
              </RadioGroup>
              {requesterType === 'dealer' && (
                <div className="space-y-2 pb-4">
                  <Label htmlFor="dealerId" className="text-white">Select Dealer *</Label>
                  <Combobox
                    value={selectedDealerId} // **FIXED**: Bind to the ID
                    onChange={handleDealerSelect} // **FIXED**: Use onChange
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
              <div className="flex justify-between items-center">
                <h3 className="text-lg font-medium text-white">Products for Service</h3>
                <Combobox key={comboboxKey} value="" onChange={handleAddProduct}
                  options={productOptions}
                  placeholder="Search to add a product..." emptyText="No products found." />
              </div>
              {servicedProducts.length === 0 && <p className="text-center text-gray-400 py-4">No products added yet.</p>}
              <div className="space-y-4">
                {servicedProducts.map((product) => (
                  <div key={product.clientId} className="bg-gray-700/50 p-4 rounded-lg border border-gray-600 space-y-4">
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="font-semibold text-white">{product.productName} - {product.model}</p>
                        <p className="text-sm text-gray-400">{product.companyName}</p>
                        <p className="text-sm text-gray-400">Service Charge: {product.serviceCharge.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}</p>
                      </div>
                      <Button type="button" variant="ghost" size="icon" className="text-red-500 hover:bg-red-900/50" onClick={() => handleRemoveProduct(product.clientId)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="space-y-2"><Label className="text-white">Quantity *</Label><Input type="number" min="1" value={product.quantity} onChange={(e) => handleProductUpdate(product.clientId, 'quantity', e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                      <div className="space-y-2"><Label className="text-white">Purchase Date *</Label><Input type="date" value={product.purchaseDate} onChange={(e) => handleProductUpdate(product.clientId, 'purchaseDate', e.target.value)} className="bg-gray-700 border-gray-600 text-white" required /></div>
                      <div className="flex items-end pb-2"><div className="flex items-center space-x-2"><Checkbox checked={product.inWarranty} onCheckedChange={(c) => handleProductUpdate(product.clientId, 'inWarranty', c)} /><Label className="text-white">In Warranty</Label></div></div>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-white">Serial Numbers *</Label>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {product.serialNumbers.map((sn, snIndex) => (
                          <Input key={snIndex} value={sn} onChange={(e) => handleSerialNumberChange(product.clientId, snIndex, e.target.value)} placeholder={`Serial Number ${snIndex + 1}`} className="bg-gray-700 border-gray-600 text-white" required />
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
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
