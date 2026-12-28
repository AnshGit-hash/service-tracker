"use client";

// components/brand-warranty/brand-form.tsx
// Adds a brand or changes one: name, contact for customers, and when its warranty starts.

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DEFAULT_EXTRA_MONTHS, DEFAULT_START_RULE, MAX_EXTRA_MONTHS, type StartRule } from "@/lib/brand-warranty/rule";
import type { BrandView } from "@/lib/services/brandWarranty.service";
import { Field, INPUT, OUTLINE, PRIMARY, Problem, SELECT, api } from "./shared";

export function BrandForm({ brand, onSaved, onCancel }: { brand?: BrandView; onSaved: (brand: BrandView) => void; onCancel?: () => void }) {
    const [name, setName] = useState(brand?.name ?? "");
    const [website, setWebsite] = useState(brand?.website ?? "");
    const [phone, setPhone] = useState(brand?.supportPhone ?? "");
    const [email, setEmail] = useState(brand?.supportEmail ?? "");
    const [startRule, setStartRule] = useState<StartRule>(brand?.startRule ?? DEFAULT_START_RULE);
    const [extraMonths, setExtraMonths] = useState(String(brand?.extraMonths ?? DEFAULT_EXTRA_MONTHS));
    const [listed, setListed] = useState(brand?.listed ?? true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        setSaved(false);
        const body = { name, website, supportPhone: phone, supportEmail: email, startRule, extraMonths: extraMonths === "" ? null : Number(extraMonths), listed };
        const result = await api<{ brand: BrandView }>(brand ? `/brands/${brand.id}` : "/brands", brand ? "PATCH" : "POST", body);
        setBusy(false);
        if (!result.ok) return setError(result.message);
        setSaved(true);
        onSaved(result.data.brand);
    };

    const upload = async (file: File | undefined) => {
        if (!brand || !file) return;
        const form = new FormData();
        form.append("file", file);
        setBusy(true);
        setError(null);
        const result = await api<{ brand: BrandView }>(`/brands/${brand.id}/logo`, "POST", form);
        setBusy(false);
        if (result.ok) onSaved(result.data.brand);
        else setError(result.message);
    };

    const removeLogo = async () => {
        if (!brand) return;
        setBusy(true);
        const result = await api<{ brand: BrandView }>(`/brands/${brand.id}/logo`, "DELETE");
        setBusy(false);
        if (result.ok) onSaved(result.data.brand);
        else setError(result.message);
    };

    return (
        <form onSubmit={save} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
                <Field id="bw-brand-name" label="Brand name" hint="Customers choose it by this name.">
                    <Input id="bw-brand-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
                </Field>
                <Field id="bw-brand-website" label="Website (optional)">
                    <Input id="bw-brand-website" maxLength={200} value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" className={INPUT} />
                </Field>
                <Field id="bw-brand-phone" label="Support phone (optional)" hint="Shown to customers with the warranty.">
                    <Input id="bw-brand-phone" type="tel" maxLength={32} value={phone} onChange={(e) => setPhone(e.target.value)} className={INPUT} />
                </Field>
                <Field id="bw-brand-email" label="Support email (optional)">
                    <Input id="bw-brand-email" type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
                </Field>
                <Field
                    id="bw-brand-rule" label="Warranty starts"
                    hint={startRule === "sale" ? "Until a sale date is entered, it counts from manufacturing and the extra months are added." : "The sale date does not change the warranty."}
                >
                    <select id="bw-brand-rule" value={startRule} onChange={(e) => setStartRule(e.target.value as StartRule)} className={SELECT}>
                        <option value="sale">On the sale date</option>
                        <option value="manufacture">On the manufacturing date</option>
                    </select>
                </Field>
                {startRule === "sale" && (
                    <Field id="bw-brand-extra" label="Extra months when the sale date is not known">
                        <Input id="bw-brand-extra" type="number" required min={0} max={MAX_EXTRA_MONTHS} value={extraMonths} onChange={(e) => setExtraMonths(e.target.value)} className={INPUT} />
                    </Field>
                )}
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-300">
                <input type="checkbox" checked={listed} onChange={(e) => setListed(e.target.checked)} className="h-4 w-4 accent-red-600" />
                Customers can check this brand on the public warranty page
            </label>
            {brand && (
                <div className="flex flex-wrap items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded picture on the storage address */}
                    {brand.logoUrl && <img src={brand.logoUrl} alt={`${brand.name} logo`} className="h-12 max-w-40 rounded bg-white object-contain p-1" />}
                    <Field id="bw-brand-logo" label="Logo (PNG, JPG or WebP, up to 2 MB)">
                        <Input id="bw-brand-logo" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} className={INPUT} />
                    </Field>
                    {brand.logoUrl && <Button type="button" size="sm" variant="outline" disabled={busy} className={OUTLINE} onClick={() => void removeLogo()}>Remove logo</Button>}
                </div>
            )}
            {brand && <p className="text-xs text-gray-400">A change of the warranty start or extra months applies to serial numbers entered from now on. Those already registered keep what they were promised.</p>}
            {error && <Problem>{error}</Problem>}
            <div className="flex items-center gap-2">
                <Button type="submit" disabled={busy} className={PRIMARY}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{brand ? "Save changes" : "Add brand"}</Button>
                {onCancel && <Button type="button" variant="outline" className={OUTLINE} onClick={onCancel}>Cancel</Button>}
                {saved && brand && <span role="status" className="text-sm text-green-400">Saved</span>}
            </div>
        </form>
    );
}
