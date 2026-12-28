"use client";

// components/brand-warranty/products-panel.tsx
// The products of one brand, with the warranty each is sold with.

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MAX_WARRANTY_MONTHS } from "@/lib/brand-warranty/rule";
import type { ProductView } from "@/lib/services/brandWarranty.service";
import { ConfirmButton, Field, INPUT, OUTLINE, PRIMARY, Problem, api, monthsLabel } from "./shared";

function ProductForm({ brandId, product, onDone, onCancel }: { brandId: string; product?: ProductView; onDone: () => void; onCancel: () => void }) {
    const [name, setName] = useState(product?.name ?? "");
    const [modelNo, setModelNo] = useState(product?.modelNo ?? "");
    const [category, setCategory] = useState(product?.category ?? "");
    const [months, setMonths] = useState(product ? String(product.warrantyMonths) : "12");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const body = { brandId, name, modelNo, category, warrantyMonths: months === "" ? null : Number(months) };
        const result = await api(product ? `/products/${product.id}` : "/products", product ? "PATCH" : "POST", body);
        setBusy(false);
        if (result.ok) onDone();
        else setError(result.message);
    };
    return (
        <form onSubmit={save} className="space-y-4 rounded-md border border-gray-700 p-4">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <Field id="bw-product-name" label="Product name"><Input id="bw-product-name" required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} className={INPUT} /></Field>
                <Field id="bw-product-model" label="Model number"><Input id="bw-product-model" required maxLength={80} value={modelNo} onChange={(e) => setModelNo(e.target.value)} className={INPUT} /></Field>
                <Field id="bw-product-category" label="Category (optional)"><Input id="bw-product-category" maxLength={80} value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT} /></Field>
                <Field id="bw-product-months" label="Warranty in months" hint="0 means no warranty.">
                    <Input id="bw-product-months" type="number" required min={0} max={MAX_WARRANTY_MONTHS} value={months} onChange={(e) => setMonths(e.target.value)} className={INPUT} />
                </Field>
            </div>
            {product && product.serials > 0 && <p className="text-xs text-gray-400">A new warranty length applies to serial numbers entered from now on. The ones already registered keep theirs.</p>}
            {error && <Problem>{error}</Problem>}
            <div className="flex gap-2">
                <Button type="submit" disabled={busy} className={PRIMARY}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{product ? "Save changes" : "Add product"}</Button>
                <Button type="button" variant="outline" className={OUTLINE} onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}

export function ProductsPanel({ brandId, products, isAdmin, onChanged }: { brandId: string; products: ProductView[]; isAdmin: boolean; onChanged: () => void }) {
    const [editing, setEditing] = useState<ProductView | "new" | null>(products.length === 0 ? "new" : null);
    const [error, setError] = useState<string | null>(null);
    const done = () => {
        setEditing(null);
        onChanged();
    };
    const remove = async (product: ProductView) => {
        setError(null);
        const result = await api(`/products/${product.id}`, "DELETE");
        if (result.ok) onChanged();
        else setError(result.message);
    };
    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardContent className="space-y-4 pt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold text-white">Products</h3>
                    {editing === null && <Button size="sm" className={PRIMARY} onClick={() => setEditing("new")}><Plus className="mr-1 h-4 w-4" />Add product</Button>}
                </div>
                {editing !== null && <ProductForm key={editing === "new" ? "new" : editing.id} brandId={brandId} product={editing === "new" ? undefined : editing} onDone={done} onCancel={() => setEditing(null)} />}
                {error && <Problem>{error}</Problem>}
                {products.length === 0 ? <p className="text-sm text-gray-400">No products yet. Add the first one, then enter its serial numbers.</p> : (
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader><TableRow className="border-gray-700">{["Product", "Model", "Category", "Warranty", "Serials", ""].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
                            <TableBody>
                                {products.map((product) => (
                                    <TableRow key={product.id} className="border-gray-700 text-gray-200">
                                        <TableCell className="font-medium text-white">{product.name}</TableCell>
                                        <TableCell>{product.modelNo}</TableCell>
                                        <TableCell>{product.category ?? "-"}</TableCell>
                                        <TableCell className="whitespace-nowrap">{monthsLabel(product.warrantyMonths)}</TableCell>
                                        <TableCell>{product.serials.toLocaleString("en-IN")}</TableCell>
                                        <TableCell>
                                            <div className="flex justify-end gap-2">
                                                <Button size="sm" variant="outline" className={OUTLINE} onClick={() => setEditing(product)}>Edit</Button>
                                                {isAdmin && product.serials === 0 && <ConfirmButton label="Delete" confirmLabel="Delete it?" onConfirm={() => void remove(product)} />}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
