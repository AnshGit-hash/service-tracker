"use client"

import type React from "react"
import { useState, useEffect, useMemo, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { X, Upload, CheckCircle, Loader2, DownloadCloud } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { useToast } from "@/hooks/use-toast"
import { Combobox } from "@/components/ui/combobox"
import { ProductForm } from "@/components/modals/product-form"
import { ExistingContactNotice, saveNewContact, useExistingContact, type PickedContact } from "@/components/contacts/existing-contact"
import { ServicedProductCard } from "@/components/modals/serviced-product-card"
import { anchorErrorFromResponse } from "@/hooks/use-serial-anchor"
import { isFirmAdminRole } from "@/lib/auth/roles"
import { contactByPhone } from "@/lib/utils/phone"
import { readDamageTicks } from "@/lib/utils/intake-damage"

// --- Interfaces ---
interface Product { id: string; name: string; modelNo: string; companyId: string; companyName: string; warranty: number; serviceCharge: number; }
interface Company { id: string; name: string; }
type Contact = PickedContact;
interface FirmDetails { name: string; address: string; email: string; type: string; phone: string; }

interface ServicedItem {
  serialNumber: string;
  problemDescription: string;
  purchaseDate: string;
  inWarranty: boolean;
  serviceCharge: number;
  waterDamage?: boolean;
  physicalDamage?: boolean;
}
interface ServicedProduct {
  clientId: string;
  productId: string;
  productName: string;
  modelNo: string;
  companyId: string;
  companyName: string;
  quantity: number;
  items: ServicedItem[];
  baseServiceCharge: number;
}
interface NewServicedProduct {
  productId: string;
  productName: string;
  modelNo: string;
  companyId: string;
  companyName: string;
  quantity: number;
  items: ServicedItem[];
  baseServiceCharge: number;
}

interface CreateServiceRequestModalProps {
  onClose: () => void
  onSubmit: () => void
}

export function CreateServiceRequestModal({ onClose, onSubmit }: CreateServiceRequestModalProps) {
  const { user } = useAuth()
  // The pre-RMA code lookup belongs to the Customer Portal module: hidden while that is off.
  const preRmaOn = useEntitlements().isModuleOn("customer-portal")
  const { toast } = useToast()

  const [firmDetails, setFirmDetails] = useState<FirmDetails | null>(null);
  const [allProducts, setAllProducts] = useState<Product[]>([])
  const [allCompanies, setAllCompanies] = useState<Company[]>([])
  const [allContacts, setAllContacts] = useState<Contact[]>([]);
  const [requesterType, setRequesterType] = useState<'customer' | 'dealer'>('customer');
  const [contactInfo, setContactInfo] = useState({ name: "", phone: "", email: "", address: "" });
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [isCreatingNewContact, setIsCreatingNewContact] = useState(false);
  const { existing: existingContact, setTaken } = useExistingContact(allContacts, contactInfo.phone, isCreatingNewContact);
  const requesterRef = useRef<HTMLDivElement>(null);
  const [servicedProducts, setServicedProducts] = useState<ServicedProduct[]>([]);
  const [billReferenceNo, setBillReferenceNo] = useState("");
  const [overallServiceCharge, setOverallServiceCharge] = useState("");
  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)
  
  // New States for Pre-RMA
  const [preRmaCode, setPreRmaCode] = useState("");
  const [isFetchingPreRma, setIsFetchingPreRma] = useState(false);
  const [validatedPreRmaCode, setValidatedPreRmaCode] = useState<string | null>(null);

  const fetchData = async () => {
    if (!user?.firmId) {
      setIsInitialLoading(false);
      return;
    }
    try {
      const [firmRes, productsRes, companiesRes, contactsRes] = await Promise.all([
        fetch(`/api/firms/${user.firmId}`),
        fetch(`/api/firm-admin/products`),
        fetch(`/api/firm-admin/companies`),
        fetch(`/api/firm-admin/contacts`)
      ]);
      if (firmRes.ok) setFirmDetails(await firmRes.json());
      if (productsRes.ok) setAllProducts(await productsRes.json());
      if (companiesRes.ok) setAllCompanies(await companiesRes.json());
      if (contactsRes.ok) setAllContacts(await contactsRes.json());
    } catch (error) {
      console.error("Error fetching initial data:", error);
      toast({ title: "Error", description: "Could not load required data.", variant: "destructive" });
    } finally {
      setIsInitialLoading(false);
    }
  };
  useEffect(() => { fetchData(); }, [user]);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleFetchPreRma = async () => {
    if (!preRmaCode || preRmaCode.length < 4) {
      toast({ title: "Invalid Code", description: "Please enter a valid Pre-RMA code.", variant: "destructive" });
      return;
    }
    setIsFetchingPreRma(true);
    try {
      const response = await fetch(`/api/firm-admin/pre-service-requests/${preRmaCode.toUpperCase()}`);
      if (!response.ok) throw new Error("Code not found or expired.");
      
      const data = await response.json();
      
      if (data.customerDetails) {
          const existingContact = contactByPhone(allContacts, data.customerDetails.phone ?? "");
          if (existingContact) {
             handleContactSelect(existingContact._id);
             toast({ title: "Contact Found", description: `Matched existing contact: ${existingContact.name}` });
          } else {
             setIsCreatingNewContact(true);
             setSelectedContact(null);
             setContactInfo({
                 name: data.customerDetails.name,
                 phone: data.customerDetails.phone,
                 email: data.customerDetails.email,
                 address: "" 
             });
             toast({ title: "Data Fetched", description: "Customer details pre-filled. Review and create contact." });
          }
      }

      if (data.data?.servicedProducts) {
          const mappedProducts = data.data.servicedProducts.map((p: any) => ({
              ...p,
              clientId: `pre-${Date.now()}-${Math.random()}`,
              companyId: "placeholder-id", // Will be updated by user via UI
              companyName: p.companyName || "Customer Specified", // Default from customer
              baseServiceCharge: 0,
              items: p.items.map((i: any) => ({
                  ...i,
                  purchaseDate: null,
                  serviceCharge: 0
              }))
          }));
          setServicedProducts(mappedProducts);
      }
      
      setValidatedPreRmaCode(data.preRmaCode);

    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setIsFetchingPreRma(false);
    }
  };

  const totalServiceCharge = useMemo(() => {
    const totalItemCharges = servicedProducts.reduce((total, product) => {
      const productTotal = product.items.reduce((itemTotal, item) => itemTotal + item.serviceCharge, 0);
      return total + productTotal;
    }, 0);
    return totalItemCharges + (Number(overallServiceCharge) || 0);
  }, [servicedProducts, overallServiceCharge]);

  const contactOptions = useMemo(() => {
    return allContacts.map(c => ({ value: c._id, label: `${c.name} - ${c.phone} (${c.type})` }));
  }, [allContacts]);

  const chooseContact = (contact: Contact) => {
    setAllContacts(prev => prev.some(c => c._id === contact._id) ? prev : [...prev, contact]);
    setSelectedContact(contact);
    setContactInfo({ name: contact.name, phone: contact.phone, email: contact.email, address: contact.address });
    setRequesterType(contact.type);
    setIsCreatingNewContact(false);
  };
  const handleContactSelect = (contactId: string) => {
    const contact = allContacts.find(c => c._id === contactId);
    if (contact) chooseContact(contact);
  };
  const handleContactCreate = (inputValue: string) => {
    setIsCreatingNewContact(true);
    setSelectedContact(null);
    setRequesterType('customer');
    const parts = inputValue.split(/[-–—\s]+/);
    if (parts.length > 1 && /\d/.test(parts[parts.length - 1])) {
      setContactInfo({ name: parts.slice(0, -1).join(' '), phone: parts[parts.length - 1], email: "", address: "" });
    } else {
      setContactInfo({ name: inputValue, phone: "", email: "", address: "" });
    }
  };
  const handleAddProductToList = (newProduct: NewServicedProduct) => {
    setServicedProducts(prev => [
      ...prev,
      { ...newProduct, clientId: `product-${Date.now()}` }
    ]);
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
    formData.append("type", "bills");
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      let finalContact: Contact;
      if (isCreatingNewContact) {
        const saved = await saveNewContact({ ...contactInfo, type: requesterType });
        if (!saved.contact) {
          if (saved.existing) setTaken(saved.existing);
          requesterRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
          throw new Error(saved.error);
        }
        finalContact = saved.contact;
        chooseContact(finalContact); // saved now: if the request itself fails, a retry must not save the contact again
      } else if (selectedContact) {
        finalContact = selectedContact;
      } else {
        throw new Error("Please select or create a requester.");
      }

      const requestData = {
        requesterType: finalContact.type,
        contactId: finalContact._id,
        servicedProducts: servicedProducts.map(({ clientId, ...rest }) => ({
          ...rest,
          baseServiceCharge: rest.baseServiceCharge,
          // The two damage ticks always go as true or false, exactly as shown on the card.
          items: rest.items.map(item => ({ ...item, ...readDamageTicks(item), status: 'in_for_service' }))
        })),
        billReferenceNo,
        billImageUrl,
        overallServiceCharge: Number(overallServiceCharge) || 0,
        preRmaCode: validatedPreRmaCode
      };

      const response = await fetch("/api/employee/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestData),
      });
      const result = await response.json();
      if (!response.ok) {
        throw anchorErrorFromResponse(result, "Failed to create service request");
      }

      const { rmaCode: officialRmaCode } = result;

      onSubmit();
      toast({
        title: "Service Request Created",
        description: `Request with RMA ${officialRmaCode} created.`,
      });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle className="text-white">Create Service Request</CardTitle>
            <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700"><X className="h-4 w-4" /></Button>
          </div>
        </CardHeader>
        <CardContent>
          {isInitialLoading ? (
            <div className="flex flex-col items-center justify-center h-96 text-white">
              <Loader2 className="h-8 w-8 animate-spin mb-4" />
              <p>Loading initial data...</p>
            </div>
          ) : (
            <div className="space-y-6">
                {/* PRE-RMA SECTION */}
                {preRmaOn && <div className="bg-yellow-900/20 border border-yellow-700/50 p-4 rounded-lg flex gap-4 items-end">
                    <div className="flex-1 space-y-2">
                        <Label className="text-yellow-400">Fetch Pre-RMA Code (Customer Self-Service)</Label>
                        <Input 
                            value={preRmaCode} 
                            onChange={(e) => setPreRmaCode(e.target.value)} 
                            placeholder="Enter Code (e.g. PRE-X9Y2)" 
                            className="bg-gray-900 border-yellow-700/50 text-white font-mono uppercase"
                        />
                    </div>
                    <Button onClick={handleFetchPreRma} disabled={isFetchingPreRma} variant="secondary" className="bg-yellow-600 text-white hover:bg-yellow-700 border-none">
                        {isFetchingPreRma ? <Loader2 className="h-4 w-4 animate-spin" /> : <DownloadCloud className="h-4 w-4 mr-2" />}
                        Fetch Data
                    </Button>
                </div>}

            <form onSubmit={handleSubmit} className="space-y-6">
              <div ref={requesterRef} className="space-y-4 p-4 border border-gray-700 rounded-lg">
                <h3 className="text-lg font-medium text-white">Requester Information</h3>
                <Combobox
                  value={selectedContact?._id || ""}
                  onChange={handleContactSelect}
                  onUnmatchedSubmit={handleContactCreate}
                  options={contactOptions}
                  placeholder={`Search for an existing contact...`}
                  emptyText={`No contact found. Type to create new.`}
                />
                {(selectedContact || isCreatingNewContact) && (
                  <div className="space-y-4 pt-4">
                    {isFirmAdminRole(user?.role) && isCreatingNewContact && (
                      <RadioGroup
                        value={requesterType}
                        onValueChange={(v) => setRequesterType(v as 'customer' | 'dealer')}
                        className="flex gap-4"
                      >
                        <div className="flex items-center space-x-2"><RadioGroupItem value="customer" id="r1" /><Label htmlFor="r1" className="text-white">Customer</Label></div>
                        <div className="flex items-center space-x-2"><RadioGroupItem value="dealer" id="r2" /><Label htmlFor="r2" className="text-white">Dealer</Label></div>
                      </RadioGroup>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2"><Label htmlFor="customerName" className="text-white">Name *</Label><Input id="customerName" value={contactInfo.name} onChange={(e) => setContactInfo(p => ({ ...p, name: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required disabled={!!selectedContact} /></div>
                      <div className="space-y-2"><Label htmlFor="phone" className="text-white">Phone *</Label><Input id="phone" value={contactInfo.phone} onChange={(e) => setContactInfo(p => ({ ...p, phone: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" required disabled={!!selectedContact} /></div>
                      {existingContact && <div className="md:col-span-2"><ExistingContactNotice contact={existingContact} onUse={chooseContact} /></div>}
                      <div className="space-y-2"><Label htmlFor="email" className="text-white">Email</Label><Input id="email" type="email" value={contactInfo.email} onChange={(e) => setContactInfo(p => ({ ...p, email: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" disabled={!!selectedContact} /></div>
                      <div className="space-y-2 md:col-span-2"><Label htmlFor="address" className="text-white">Address</Label><Textarea id="address" value={contactInfo.address} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setContactInfo(p => ({ ...p, address: e.target.value }))} className="bg-gray-700 border-gray-600 text-white" rows={2} disabled={!!selectedContact} /></div>
                    </div>
                  </div>
                )}
              </div>
              <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                <h3 className="text-lg font-medium text-white">Products for Service</h3>
                {servicedProducts.map((product) => (
                  <ServicedProductCard
                    key={product.clientId}
                    product={product}
                    allCompanies={allCompanies} // <-- PASSED NEW PROP
                    warrantyMonths={allProducts.find(p => p.id === product.productId)?.warranty}
                    contactId={selectedContact?._id}
                    onUpdate={handleUpdateProductInList}
                    onRemove={handleRemoveProduct}
                  />
                ))}
                <ProductForm
                  allProducts={allProducts}
                  allCompanies={allCompanies}
                  contactId={selectedContact?._id}
                  onProductAdd={handleAddProductToList}
                  onDataRefresh={fetchData}
                />
              </div>
              <div className="space-y-4 p-4 border border-gray-700 rounded-lg">
                <h3 className="text-lg font-medium text-white">Bill & Charges</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                  <div className="space-y-2">
                    <Label htmlFor="billReferenceNo" className="text-white">Bill Reference No. (Optional)</Label>
                    <Input id="billReferenceNo" value={billReferenceNo} onChange={(e) => setBillReferenceNo(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="overallServiceCharge" className="text-white">Overall Service Charge (Rs.)</Label>
                    <Input id="overallServiceCharge" type="number" value={overallServiceCharge} onChange={(e) => setOverallServiceCharge(e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="e.g., 150" />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <Label className="text-white">Upload Bill (Optional)</Label>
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
                  <div className="md:col-span-2 text-right">
                    <p className="text-sm text-gray-400">Grand Total (Items + Overall)</p>
                    <p className="text-2xl font-bold text-white">Rs. {totalServiceCharge.toFixed(2)}</p>
                  </div>
                </div>
              </div>
              <div className="flex justify-end space-x-4 pt-4">
                <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                <Button type="submit" disabled={loading || uploading || servicedProducts.length === 0} className="bg-red-600 hover:bg-red-700">{loading ? "Creating..." : "Create Service Request"}</Button>
              </div>
            </form>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}