"use client";

// components/brand-warranty/brand-warranty-view.tsx
// The Brand Warranty tab of a firm admin or employee (docs/BRAND_WARRANTY.md): choose a brand, then its products, serial
// numbers and entries. Brands themselves are added and changed by the firm admin only.

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, Plus } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { BrandView, ProductView } from "@/lib/services/brandWarranty.service";
import { BrandForm } from "./brand-form";
import { EntriesPanel, MissesPanel } from "./entries-panel";
import { EntryPanel } from "./entry-panel";
import { ProductsPanel } from "./products-panel";
import { RegisterPanel } from "./register-panel";
import { OUTLINE, PRIMARY, Problem, SELECT, api, count } from "./shared";

type Section = "add" | "register" | "products" | "entries" | "unknown" | "brand";
const SECTIONS: { value: Section; label: string; adminOnly?: boolean }[] = [
    { value: "add", label: "Add serials" },
    { value: "register", label: "Serial numbers" },
    { value: "products", label: "Products" },
    { value: "entries", label: "Entries" },
    { value: "unknown", label: "Unknown serials" },
    { value: "brand", label: "Brand settings", adminOnly: true },
];

export function BrandWarrantyView() {
    const { user } = useAuth();
    const isAdmin = user?.role !== "employee";
    const [brands, setBrands] = useState<BrandView[] | null>(null);
    const [brandId, setBrandId] = useState("");
    const [products, setProducts] = useState<{ brandId: string; rows: ProductView[] } | null>(null);
    const [section, setSection] = useState<Section>("add");
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const loadBrands = useCallback(async () => {
        const result = await api<{ brands: BrandView[] }>("/brands");
        if (!result.ok) return setError(result.message);
        setError(null);
        setBrands(result.data.brands);
        setBrandId((current) => (result.data.brands.some((b) => b.id === current) ? current : result.data.brands[0]?.id ?? ""));
    }, []);
    const loadProducts = useCallback(async (id: string) => {
        const result = await api<{ products: ProductView[] }>(`/products?brandId=${id}`);
        if (result.ok) setProducts({ brandId: id, rows: result.data.products });
        else setError(result.message);
    }, []);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load when shown
    useEffect(() => { void loadBrands(); }, [loadBrands]);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the chosen brand's products
    useEffect(() => { if (brandId) void loadProducts(brandId); }, [brandId, loadProducts]);

    const refresh = () => {
        void loadBrands();
        void loadProducts(brandId);
    };
    const brand = brands?.find((b) => b.id === brandId);
    const rows = products?.brandId === brandId ? products.rows : null;
    const shown: Section = section === "add" && rows?.length === 0 ? "products" : section;

    if (!brands) return error ? <Problem>{error}</Problem> : <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-gray-400" aria-label="Loading" /></div>;

    if (brands.length === 0 || adding) {
        return (
            <Card className="bg-gray-800 border-gray-700">
                <CardContent className="space-y-4 pt-6">
                    <h2 className="text-xl font-semibold text-white">{brands.length === 0 ? "Add your brand" : "Add another brand"}</h2>
                    {isAdmin ? (
                        <BrandForm
                            onCancel={adding ? () => setAdding(false) : undefined}
                            onSaved={(saved) => {
                                setAdding(false);
                                setBrandId(saved.id);
                                setSection("add");
                                void loadBrands();
                            }}
                        />
                    ) : <p className="text-sm text-gray-400">Your firm admin has to add the brand first.</p>}
                </CardContent>
            </Card>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                    {brands.length > 1 ? (
                        <select aria-label="Brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} className={`${SELECT} w-auto min-w-48 text-base font-semibold`}>
                            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                    ) : <h2 className="text-xl font-semibold text-white">{brand?.name}</h2>}
                    {brand && <span className="text-sm text-gray-400">{count(brand.products, "product")}, {count(brand.serials, "serial number")}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                    {brand?.listed && (
                        <Button asChild size="sm" variant="outline" className={OUTLINE}>
                            <a href={`/warranty?brand=${encodeURIComponent(brand.slug)}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />Customer page</a>
                        </Button>
                    )}
                    {isAdmin && <Button size="sm" className={PRIMARY} onClick={() => setAdding(true)}><Plus className="mr-1 h-4 w-4" />Add brand</Button>}
                </div>
            </div>

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Brand Warranty sections">
                {SECTIONS.filter((s) => isAdmin || !s.adminOnly).map((s) => (
                    <Button key={s.value} role="tab" aria-selected={shown === s.value} size="sm" variant="ghost" onClick={() => setSection(s.value)} className={shown === s.value ? "bg-gray-700 text-white" : "text-gray-300 hover:bg-gray-700 hover:text-white"}>{s.label}</Button>
                ))}
            </div>

            {error && <Problem>{error}</Problem>}
            {!brand || !rows ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-gray-400" aria-label="Loading" /></div> : (
                <div key={brandId}>
                    {shown === "add" && <EntryPanel products={rows} onSaved={refresh} />}
                    {shown === "register" && <RegisterPanel brandId={brandId} products={rows} />}
                    {shown === "products" && <ProductsPanel brandId={brandId} products={rows} isAdmin={isAdmin} onChanged={refresh} />}
                    {shown === "entries" && <EntriesPanel brandId={brandId} isAdmin={isAdmin} onChanged={refresh} />}
                    {shown === "unknown" && <MissesPanel brandId={brandId} />}
                    {shown === "brand" && isAdmin && (
                        <Card className="bg-gray-800 border-gray-700"><CardContent className="pt-6"><BrandForm key={`${brand.id}:${brand.logoUrl}`} brand={brand} onSaved={() => void loadBrands()} /></CardContent></Card>
                    )}
                </div>
            )}
        </div>
    );
}
