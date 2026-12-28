"use client";

// components/brand-warranty/warranty-lookup.tsx
// Brand, serial number, answer: the public page and the "Check warranty" button of the dashboards (docs/BRAND_WARRANTY.md).

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Ban, Loader2, Search, ShieldCheck, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PublicBrand, PublicWarranty } from "@/lib/services/brandWarranty.service";
import { count, dayLabel } from "./shared";

type Answer = { kind: "result"; result: PublicWarranty } | { kind: "unknown"; brand?: PublicBrand; serial: string } | { kind: "error"; message: string };

const HEADLINE = {
    active: { title: "In warranty", icon: ShieldCheck, tone: "border-green-600/60 bg-green-500/10 text-green-300" },
    extra: { title: "In warranty", icon: ShieldCheck, tone: "border-green-600/60 bg-green-500/10 text-green-300" },
    expired: { title: "Warranty expired", icon: ShieldX, tone: "border-red-600/60 bg-red-500/10 text-red-300" },
    none: { title: "No warranty on this product", icon: ShieldX, tone: "border-gray-600 bg-gray-700/40 text-gray-200" },
    blocked: { title: "Please contact the brand", icon: Ban, tone: "border-yellow-600/60 bg-yellow-500/10 text-yellow-200" },
} as const;

function Contact({ brand }: { brand?: PublicBrand }) {
    if (!brand || !(brand.supportPhone || brand.supportEmail || brand.website)) return null;
    return (
        <p className="text-sm text-gray-300">
            Need help? Contact {brand.name}:{" "}
            {brand.supportPhone && <a className="text-white underline" href={`tel:${brand.supportPhone.replace(/[^+\d]/g, "")}`}>{brand.supportPhone}</a>}
            {brand.supportPhone && brand.supportEmail && ", "}
            {brand.supportEmail && <a className="text-white underline" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>}
            {(brand.supportPhone || brand.supportEmail) && brand.website && ", "}
            {brand.website && <a className="text-white underline" href={brand.website} target="_blank" rel="noopener noreferrer nofollow">{new URL(brand.website).hostname}</a>}
        </p>
    );
}

function ResultCard({ result }: { result: PublicWarranty }) {
    const { warranty, product, brand } = result;
    const head = HEADLINE[warranty.status];
    const Icon = head.icon;
    const until = warranty.extraThrough ?? warranty.coveredThrough;
    const facts: [string, string][] = [
        ["Brand", brand.name],
        ["Product", product.name],
        ["Model", product.modelNo],
        ...(product.category ? [["Category", product.category] as [string, string]] : []),
        ["Serial number", result.serial],
        ...(warranty.coveredThrough && warranty.startsOn ? [[warranty.basis === "sale" ? "Warranty from (sale date)" : "Warranty from (manufacturing date)", dayLabel(warranty.startsOn)] as [string, string]] : []),
        ...(until ? [["Warranty until", dayLabel(until)] as [string, string]] : []),
    ];
    return (
        <div className="space-y-4 text-left">
            <div className={`flex items-center gap-4 rounded-lg border p-5 ${head.tone}`}>
                <Icon className="h-10 w-10 shrink-0" />
                <div>
                    <p className="text-2xl font-bold">{head.title}</p>
                    {warranty.daysLeft > 0 && until && <p>Until {dayLabel(until)}, {count(warranty.daysLeft, "day")} left</p>}
                    {warranty.status === "expired" && until && <p>It ended on {dayLabel(until)}</p>}
                    {warranty.status === "blocked" && <p>The brand has marked this serial number as not valid for warranty.</p>}
                </div>
            </div>
            <dl className="divide-y divide-gray-700 rounded-lg border border-gray-700 bg-gray-800">
                {facts.map(([label, value]) => (
                    <div key={label} className="flex flex-wrap justify-between gap-x-6 gap-y-1 px-5 py-3">
                        <dt className="text-gray-400">{label}</dt>
                        <dd className="break-all font-medium text-white">{value}</dd>
                    </div>
                ))}
            </dl>
            {warranty.basis === "manufacture" && warranty.extraThrough && (
                <p className="text-sm text-gray-400">The brand has no sale date for this unit, so the warranty is counted from manufacturing with extra months added. Keep your bill: it may give you a later date.</p>
            )}
            <Contact brand={brand} />
        </div>
    );
}

interface LookupProps {
    /** The address that answers: the public one, or the one for signed-in people. */
    url: string;
    initialBrand?: string;
    /** With a known brand, checked at once. */
    initialSerial?: string;
    /** Told whenever another brand is chosen. */
    onBrand?: (brand: PublicBrand | undefined) => void;
    /** For checking one unit after another: starts in the serial box, and the number stays selected so the next scan replaces it. */
    many?: boolean;
}

export function WarrantyLookup({ url, initialBrand = "", initialSerial = "", onBrand, many }: LookupProps) {
    const id = useId();
    const [brands, setBrands] = useState<PublicBrand[] | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [slug, setSlug] = useState(initialBrand);
    const [serial, setSerial] = useState(initialSerial);
    const [busy, setBusy] = useState(false);
    const [answer, setAnswer] = useState<Answer | null>(null);
    const started = useRef(false);
    const latest = useRef(0);
    const serialBox = useRef<HTMLInputElement>(null);
    const brandBox = useRef<HTMLSelectElement>(null);

    const check = useCallback(async (brand: string, typed: string) => {
        const turn = ++latest.current;
        setBusy(true);
        setAnswer(null);
        if (many) serialBox.current?.select(); // a scan before the answer arrives replaces the number too
        let next: Answer;
        try {
            const res = await fetch(`${url}?${new URLSearchParams({ brand, serial: typed })}`, { cache: "no-store" });
            const body = await res.json().catch(() => null);
            if (res.ok) next = { kind: "result", result: body as PublicWarranty };
            else if (body?.code === "SERIAL_NOT_FOUND") next = { kind: "unknown", brand: body.brand, serial: typed };
            else next = { kind: "error", message: body?.error || "Could not check the warranty. Please try again." };
        } catch {
            next = { kind: "error", message: "Could not reach the server. Check your connection and try again." };
        }
        if (turn !== latest.current) return; // the brand or number was changed meanwhile
        setAnswer(next);
        setBusy(false);
        if (many) serialBox.current?.select();
    }, [url, many]);

    /** The brand or number changed: an answer on screen, or on its way, is no longer for what is typed. */
    const forget = () => {
        latest.current++;
        setAnswer(null);
        setBusy(false);
    };
    const choose = (next: string, from = brands) => {
        setSlug(next);
        onBrand?.(from?.find((b) => b.slug === next));
    };

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        fetch("/api/public/warranty/brands", { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
            .then((body: { brands: PublicBrand[] }) => {
                setBrands(body.brands);
                const known = body.brands.some((b) => b.slug === slug);
                choose(known ? slug : body.brands.length === 1 ? body.brands[0].slug : "", body.brands);
                if (known && serial) void check(slug, serial);
            })
            .catch(() => setLoadError(true));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with what the screen was opened with
    }, []);

    useEffect(() => {
        if (many && brands) (brandBox.current?.value ? serialBox : brandBox).current?.focus();
    }, [many, brands]);

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (slug && serial.trim()) void check(slug, serial.trim());
    };

    return (
        <div className="space-y-6">
            {loadError && <p role="alert" className="text-center text-red-300">Could not load the brands. Please reload the page.</p>}
            {!brands && !loadError && <div className="flex justify-center py-10"><Loader2 className="h-7 w-7 animate-spin text-gray-400" aria-label="Loading" /></div>}
            {brands?.length === 0 && <p className="text-center text-gray-300">No brand can be checked here yet.</p>}

            {brands && brands.length > 0 && (
                <form onSubmit={submit} className="space-y-4 rounded-lg border border-gray-700 bg-gray-800 p-5">
                    <div className="space-y-1.5">
                        <label htmlFor={`${id}-brand`} className="text-sm text-gray-300">Brand</label>
                        <select id={`${id}-brand`} ref={brandBox} required value={slug} onChange={(e) => { choose(e.target.value); forget(); }} className="h-12 w-full rounded-md border border-gray-600 bg-gray-700 px-3 text-lg text-white">
                            <option value="">Choose the brand</option>
                            {brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
                        </select>
                    </div>
                    <div className="space-y-1.5">
                        <label htmlFor={`${id}-serial`} className="text-sm text-gray-300">Serial number</label>
                        <Input id={`${id}-serial`} ref={serialBox} required maxLength={120} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} value={serial} onChange={(e) => { setSerial(e.target.value); forget(); }} className="h-12 border-gray-600 bg-gray-700 font-mono text-lg text-white" />
                    </div>
                    <Button type="submit" size="lg" disabled={busy} className="h-12 w-full bg-red-600 text-white hover:bg-red-700">
                        {busy ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Search className="mr-2 h-5 w-5" />}Check warranty
                    </Button>
                </form>
            )}

            <div aria-live="polite">
                {answer?.kind === "result" && <ResultCard result={answer.result} />}
                {answer?.kind === "unknown" && (
                    <div className="space-y-4">
                        <div className="flex items-center gap-4 rounded-lg border border-yellow-600/60 bg-yellow-500/10 p-5 text-yellow-200">
                            <AlertTriangle className="h-10 w-10 shrink-0" />
                            <div>
                                <p className="text-xl font-bold">Serial number not found</p>
                                <p className="break-words">{answer.brand?.name ?? "The brand"} has no unit registered as {answer.serial}. Check the number again; 0 and O, and 1 and I, are easily mixed up.</p>
                            </div>
                        </div>
                        <Contact brand={answer.brand} />
                    </div>
                )}
                {answer?.kind === "error" && <p role="alert" className="rounded-lg border border-red-600/60 bg-red-500/10 p-5 text-red-300">{answer.message}</p>}
            </div>
        </div>
    );
}
