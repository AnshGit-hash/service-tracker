"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2, Plus, Trash2, Upload, FileText } from "lucide-react"

interface InstallationBillUploadModalProps {
    installation: any;
    onClose: () => void;
    onSubmit: () => void;
}

interface ItemRow {
    productName: string;
    model: string;
    serialNumber: string;
    notes: string;
}

export function InstallationBillUploadModal({ installation, onClose, onSubmit }: InstallationBillUploadModalProps) {
    const { toast } = useToast();
    const [file, setFile] = useState<File | null>(null);
    const [billUrl, setBillUrl] = useState<string | null>(installation.billUrl || null);
    const [uploading, setUploading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [items, setItems] = useState<ItemRow[]>(
        installation.items?.length
            ? installation.items.map((i: any) => ({ productName: i.productName || "", model: i.model || "", serialNumber: i.serialNumber || "", notes: i.notes || "" }))
            : [{ productName: "", model: "", serialNumber: "", notes: "" }]
    );

    const handleUpload = async () => {
        if (!file) return;
        setUploading(true);
        try {
            const formData = new FormData();
            formData.append("file", file);
            formData.append("type", "bills");
            const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
            const uploadData = await uploadRes.json().catch(() => ({}));
            if (!uploadRes.ok) throw new Error(uploadData.error || "Upload failed.");

            const billRes = await fetch(`/api/installation/requests/${installation._id}/bill`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ billUrl: uploadData.fileUrl }),
            });
            const billData = await billRes.json().catch(() => ({}));
            if (!billRes.ok) throw new Error(billData.error || "Failed to save bill.");

            setBillUrl(uploadData.fileUrl);
            toast({ title: "Bill Uploaded", description: "Now enter the serials/products shown on the bill below." });
        } catch (error: any) {
            toast({ title: "Error", description: error.message || "Failed to upload bill.", variant: "destructive" });
        } finally {
            setUploading(false);
        }
    };

    const handleItemChange = (index: number, field: keyof ItemRow, value: string) => {
        setItems((prev) => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            return next;
        });
    };

    const addRow = () => setItems((prev) => [...prev, { productName: "", model: "", serialNumber: "", notes: "" }]);
    const removeRow = (index: number) => setItems((prev) => prev.filter((_, i) => i !== index));

    const handleSaveItems = async () => {
        const validItems = items.filter((i) => i.productName.trim() && i.serialNumber.trim());
        if (validItems.length === 0) {
            toast({ title: "Validation Error", description: "Add at least one item with a product name and serial number.", variant: "destructive" });
            return;
        }

        setSaving(true);
        try {
            const res = await fetch(`/api/installation/requests/${installation._id}/items`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ items: validItems }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                toast({ title: "Items Saved", description: `${validItems.length} installed item(s) recorded.` });
                onSubmit();
            } else {
                toast({ title: "Error", description: data.error || "Failed to save items.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Bill &amp; Installed Items</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Upload the purchase bill, then type in the product/serial details it shows — check the uploaded bill as you go.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-2">
                    <div className="rounded-md border border-gray-700 bg-gray-800/60 p-3 space-y-3">
                        <Label className="text-gray-300">Bill Image / PDF</Label>
                        {billUrl && (
                            <a href={billUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-blue-400 underline">
                                <FileText className="h-4 w-4" /> View uploaded bill
                            </a>
                        )}
                        <div className="flex items-center gap-2">
                            <Input type="file" accept="image/*,.pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} className="bg-gray-900 border-gray-700 text-white" />
                            <Button type="button" onClick={handleUpload} disabled={!file || uploading} className="bg-blue-600 hover:bg-blue-700 shrink-0">
                                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                            </Button>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <Label className="text-gray-300">Installed Items (type in what the bill shows)</Label>
                        {items.map((item, index) => (
                            <div key={index} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 rounded-md border border-gray-700 bg-gray-800/40 p-2">
                                <Input placeholder="Product name" value={item.productName} onChange={(e) => handleItemChange(index, "productName", e.target.value)} className="bg-gray-900 border-gray-700 text-white" />
                                <Input placeholder="Model (optional)" value={item.model} onChange={(e) => handleItemChange(index, "model", e.target.value)} className="bg-gray-900 border-gray-700 text-white" />
                                <Input placeholder="Serial number" value={item.serialNumber} onChange={(e) => handleItemChange(index, "serialNumber", e.target.value)} className="bg-gray-900 border-gray-700 text-white" />
                                <Button type="button" variant="destructive" size="icon" onClick={() => removeRow(index)} disabled={items.length === 1}>
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        ))}
                        <Button type="button" variant="outline" size="sm" className="border-dashed" onClick={addRow}>
                            <Plus className="h-4 w-4 mr-2" /> Add Item
                        </Button>
                    </div>
                </div>

                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={handleSaveItems} disabled={saving} className="bg-green-600 hover:bg-green-700 text-white">
                        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Save Items
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
