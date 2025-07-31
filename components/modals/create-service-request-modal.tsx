"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Checkbox } from "@/components/ui/checkbox"
import { X, Search, Upload, CheckCircle } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useToast } from "@/hooks/use-toast"

interface Product {
  id: string
  name: string
  model: string
  companyName: string
  serviceCharge: number
}

interface CreateServiceRequestModalProps {
  onClose: () => void
  onSubmit: () => void
}

export function CreateServiceRequestModal({ onClose, onSubmit }: CreateServiceRequestModalProps) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [products, setProducts] = useState<Product[]>([])
  const [filteredProducts, setFilteredProducts] = useState<Product[]>([])
  const [searchTerm, setSearchTerm] = useState("")
  const [formData, setFormData] = useState({
    customerName: "",
    customerPhone: "",
    customerEmail: "",
    customerAddress: "",
    productId: "",
    serialNo: "",
    purchaseDate: "",
    problemDescription: "",
    inWarranty: true,
    billImageBase64: "" as string | null,
    // **NEW**: Added billReferenceNo to the form state
    billReferenceNo: "",
  })
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)

  useEffect(() => {
    if (user?.firmId) {
      fetchProducts()
    }
  }, [user])

  useEffect(() => {
    const filtered = products.filter(
      (product) =>
        product.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        product.model.toLowerCase().includes(searchTerm.toLowerCase()),
    )
    setFilteredProducts(filtered)
  }, [searchTerm, products])

  const fetchProducts = async () => {
    try {
      const response = await fetch(`/api/firm-admin/products`)
      if (response.ok) {
        const data = await response.json()
        setProducts(data)
      }
    } catch (error) {
      console.error("Error fetching products:", error)
    }
  }

  const handleInputChange = (field: string, value: string | boolean) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  const handleProductSelect = (productId: string) => {
    const product = products.find((p) => p.id === productId)
    setSelectedProduct(product || null)
    setFormData((prev) => ({ ...prev, productId }))
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;

    setUploading(true);
    setFileName(file.name);

    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const result = await response.json();

      if (response.ok) {
        setFormData(prev => ({ ...prev, billImageBase64: result.dataUri }));
        toast({ title: "Success", description: "Bill image uploaded." });
      } else {
        throw new Error(result.error || "Upload failed");
      }
    } catch (error: any) {
      setFileName(null);
      toast({ title: "Upload Error", description: error.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)

    try {
      const requestData = {
        ...formData,
        estimatedCost: !formData.inWarranty && selectedProduct ? selectedProduct.serviceCharge : null,
      };

      const response = await fetch("/api/employee/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestData),
      })

      const result = await response.json();

      if (response.ok) {
        onSubmit()
        toast({
          title: "Service Request Created",
          description: `Request created with RMA code: ${result.rmaCode}`,
        })
      } else {
        throw new Error(result.error || "Failed to create service request")
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Please try again.",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700">
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle className="text-white">Create Service Request</CardTitle>
              <CardDescription className="text-gray-400">Add a new service request</CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Customer Information */}
            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Customer Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="customerName" className="text-white">Customer Name *</Label>
                  <Input id="customerName" value={formData.customerName} onChange={(e) => handleInputChange("customerName", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phone" className="text-white">Phone *</Label>
                  <Input id="phone" value={formData.customerPhone} onChange={(e) => handleInputChange("customerPhone", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email" className="text-white">Email (Optional)</Label>
                  <Input id="email" type="email" value={formData.customerEmail} onChange={(e) => handleInputChange("customerEmail", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="address" className="text-white">Address *</Label>
                <Textarea id="address" value={formData.customerAddress} onChange={(e) => handleInputChange("customerAddress", e.target.value)} className="bg-gray-700 border-gray-600 text-white" rows={2} required />
              </div>
            </div>

            {/* Product Information */}
            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Product Information</h3>
              <div className="space-y-2">
                <Label htmlFor="productId" className="text-white">Select Product *</Label>
                <Select value={formData.productId} onValueChange={handleProductSelect}>
                  <SelectTrigger className="bg-gray-700 border-gray-600 text-white">
                    <SelectValue placeholder="Click to search and select a product" />
                  </SelectTrigger>
                  <SelectContent className="bg-gray-800 border-gray-600 max-h-60">
                    <div className="p-2">
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                        <Input
                          placeholder="Search by name or model..."
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="pl-10 bg-gray-700 border-gray-600 text-white"
                        />
                      </div>
                    </div>
                    {filteredProducts.map((product) => (
                      <SelectItem key={product.id} value={product.id}>
                        {product.name} - {product.model} ({product.companyName})
                      </SelectItem>
                    ))}
                    {filteredProducts.length === 0 && <div className="text-center text-sm text-gray-400 p-4">No products found.</div>}
                  </SelectContent>
                </Select>
              </div>

              {selectedProduct && (
                <div className="bg-gray-700 p-4 rounded-lg">
                  <h4 className="text-white font-medium mb-2">Selected Product Details</h4>
                  <div className="grid grid-cols-2 gap-4 text-sm text-gray-300">
                    <div><strong>Product:</strong> {selectedProduct.name}</div>
                    <div><strong>Model:</strong> {selectedProduct.model}</div>
                    <div><strong>Company:</strong> {selectedProduct.companyName}</div>
                    <div><strong>Service Charge:</strong> ₹{selectedProduct.serviceCharge}</div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="serialNumber" className="text-white">Serial Number *</Label>
                  <Input id="serialNumber" value={formData.serialNo} onChange={(e) => handleInputChange("serialNo", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="purchaseDate" className="text-white">Purchase Date *</Label>
                  <Input id="purchaseDate" type="date" value={formData.purchaseDate} onChange={(e) => handleInputChange("purchaseDate", e.target.value)} className="bg-gray-700 border-gray-600 text-white" required />
                </div>
              </div>
            </div>

            {/* Issue Details */}
            <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
              <h3 className="text-lg font-medium text-white">Issue Details</h3>
              <div className="space-y-2">
                <Label htmlFor="problem" className="text-white">Problem Description *</Label>
                <Textarea id="problem" value={formData.problemDescription} onChange={(e) => handleInputChange("problemDescription", e.target.value)} className="bg-gray-700 border-gray-600 text-white" rows={3} placeholder="Describe the issue..." required />
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox id="inWarranty" checked={formData.inWarranty} onCheckedChange={(checked) => handleInputChange("inWarranty", checked as boolean)} className="border-gray-600" />
                <Label htmlFor="inWarranty" className="text-white">Product is in warranty</Label>
              </div>

              {/* **NEW**: Bill Reference and Upload Section */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="billReferenceNo" className="text-white">Bill Reference No. (Optional)</Label>
                  <Input id="billReferenceNo" value={formData.billReferenceNo} onChange={(e) => handleInputChange("billReferenceNo", e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="billImage" className="text-white">Upload Bill (Optional)</Label>
                  <div className="flex items-center space-x-2">
                    <Label htmlFor="billImage" className="flex-1 cursor-pointer">
                      <div className="flex items-center justify-center w-full px-3 py-2 text-sm text-gray-300 bg-gray-700 border border-gray-600 rounded-md hover:bg-gray-600">
                        {uploading ? "Uploading..." : (fileName ? <CheckCircle className="h-4 w-4 mr-2 text-green-400" /> : <Upload className="h-4 w-4 mr-2" />)}
                        {uploading ? "Please wait..." : (fileName || "Choose a file")}
                      </div>
                    </Label>
                    <Input id="billImage" type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                  </div>
                </div>
              </div>

              {!formData.inWarranty && selectedProduct && (
                <div className="bg-red-900/20 border border-red-600 p-4 rounded-lg">
                  <h4 className="text-red-400 font-medium mb-2">Out of Warranty Service</h4>
                  <p className="text-gray-300 text-sm">Estimated service charge: <strong className="text-xl">₹{selectedProduct.serviceCharge}</strong></p>
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-4 pt-4">
              <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
              <Button type="submit" disabled={loading || uploading || !selectedProduct} className="bg-red-600 hover:bg-red-700">
                {loading ? "Creating..." : "Create Service Request"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
