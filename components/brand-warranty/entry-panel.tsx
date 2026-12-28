"use client";

// components/brand-warranty/entry-panel.tsx
// Enters the serial numbers of units produced: typed or scanned, as a range, from Excel, or numbered by the system.
// Always in two steps: Check shows what would be saved (new, repeated, already registered), then Save writes it.

import { useState } from "react";
import { CheckCircle2, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { parseSerialText } from "@/lib/brand-warranty/serials";
import type { SerialSource } from "@/lib/models/brandWarranty.model";
import type { BatchView, EntryPreview, ProductView } from "@/lib/services/brandWarranty.service";
import { downloadBatch } from "./entries-panel";
import { readSerialFile, saveSheet } from "./files";
import { Field, INPUT, OUTLINE, PRIMARY, Problem, SELECT, api, count, dayLabel, monthsLabel } from "./shared";

const WAYS: { value: SerialSource; label: string }[] = [
    { value: "list", label: "Scan or type" },
    { value: "range", label: "Range" },
    { value: "file", label: "Excel file" },
    { value: "generated", label: "Number them for me" },
];

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10); // the India day

type Checked = { body: Record<string, unknown>; preview: EntryPreview };

export function EntryPanel({ products, onSaved }: { products: ProductView[]; onSaved: () => void }) {
    const [productId, setProductId] = useState(products[0]?.id ?? "");
    const [manufacturedOn, setManufacturedOn] = useState(today);
    const [reference, setReference] = useState("");
    const [source, setSource] = useState<SerialSource>("list");
    const [text, setText] = useState("");
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [prefix, setPrefix] = useState("");
    const [digits, setDigits] = useState("5");
    const [quantity, setQuantity] = useState("");
    const [file, setFile] = useState<{ name: string; entries: { serial: string; saleDate: string | null }[]; errors: string[] } | null>(null);
    const [checked, setChecked] = useState<Checked | null>(null);
    const [saved, setSaved] = useState<{ batch: BatchView; skipped: number } | null>(null);
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState<string[]>([]);

    /** Any change makes the last check out of date. */
    const change = <T,>(set: (value: T) => void) => (value: T) => {
        set(value);
        setChecked(null);
        setSaved(null);
        setErrors([]);
    };

    const pickFile = async (picked: File | undefined) => {
        if (!picked) return;
        setBusy(true);
        const read = await readSerialFile(picked);
        setBusy(false);
        change(setFile)({ name: picked.name, ...read });
    };

    const check = async (event: React.FormEvent) => {
        event.preventDefault();
        setErrors([]);
        setSaved(null);
        const body: Record<string, unknown> = { productId, manufacturedOn, reference, source };
        if (source === "list") {
            const read = parseSerialText(text);
            if (read.errors.length > 0) return setErrors(read.errors);
            body.serials = read.serials;
        } else if (source === "file") {
            if (!file) return setErrors(["Choose a file."]);
            if (file.errors.length > 0) return;
            body.serials = file.entries;
        } else if (source === "range") Object.assign(body, { from, to });
        else Object.assign(body, { prefix, digits: Number(digits), quantity: Number(quantity) });
        setBusy(true);
        const result = await api<{ preview: EntryPreview }>("/batches", "POST", { ...body, preview: true });
        setBusy(false);
        if (result.ok) setChecked({ body, preview: result.data.preview });
        else setErrors([result.message]);
    };

    const save = async () => {
        if (!checked) return;
        setBusy(true);
        setErrors([]);
        const result = await api<{ batch: BatchView; skipped: number }>("/batches", "POST", { ...checked.body, skipExisting: checked.preview.existingCount > 0 });
        setBusy(false);
        setChecked(null);
        if (!result.ok) return setErrors([result.message]);
        setSaved(result.data);
        setText("");
        setFrom("");
        setTo("");
        setQuantity("");
        setFile(null);
        onSaved();
    };

    const preview = checked?.preview;
    return (
        <Card className="bg-gray-800 border-gray-700">
            <CardContent className="space-y-5 pt-6">
                <form onSubmit={check} className="space-y-5">
                    <div className="grid gap-4 md:grid-cols-3">
                        <Field id="bw-entry-product" label="Product">
                            <select id="bw-entry-product" required value={productId} onChange={(e) => change(setProductId)(e.target.value)} className={SELECT}>
                                {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.modelNo})</option>)}
                            </select>
                        </Field>
                        <Field id="bw-entry-date" label="Manufacturing date">
                            <Input id="bw-entry-date" type="date" required max={today()} value={manufacturedOn} onChange={(e) => change(setManufacturedOn)(e.target.value)} className={`${INPUT} [color-scheme:dark]`} />
                        </Field>
                        <Field id="bw-entry-ref" label="Batch reference (optional)">
                            <Input id="bw-entry-ref" maxLength={80} value={reference} onChange={(e) => change(setReference)(e.target.value)} className={INPUT} />
                        </Field>
                    </div>

                    <div role="radiogroup" aria-label="How to enter the serial numbers" className="flex flex-wrap gap-2">
                        {WAYS.map((way) => (
                            <Button key={way.value} type="button" role="radio" aria-checked={source === way.value} size="sm" variant="outline" onClick={() => change(setSource)(way.value)} className={source === way.value ? "border-red-600 bg-red-600 text-white hover:bg-red-700 hover:text-white" : OUTLINE}>
                                {way.label}
                            </Button>
                        ))}
                    </div>

                    {source === "list" && (
                        <Field id="bw-entry-list" label="Serial numbers" hint="One per line. A scanner that presses Enter works here. You can also type a range on a line, such as ZI-001 to ZI-500.">
                            <Textarea id="bw-entry-list" required rows={8} value={text} onChange={(e) => change(setText)(e.target.value)} className={`${INPUT} font-mono`} />
                        </Field>
                    )}
                    {source === "range" && (
                        <div className="grid gap-4 md:grid-cols-2">
                            <Field id="bw-entry-from" label="First serial number"><Input id="bw-entry-from" required value={from} onChange={(e) => change(setFrom)(e.target.value)} placeholder="ZI-001" className={`${INPUT} font-mono`} /></Field>
                            <Field id="bw-entry-to" label="Last serial number"><Input id="bw-entry-to" required value={to} onChange={(e) => change(setTo)(e.target.value)} placeholder="ZI-500" className={`${INPUT} font-mono`} /></Field>
                        </div>
                    )}
                    {source === "file" && (
                        <div className="space-y-2">
                            <Field id="bw-entry-file" label="Excel or CSV file" hint='A column headed "Serial number", and if you have it a column headed "Sale date" (day/month/year).'>
                                <Input id="bw-entry-file" type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} className={INPUT} />
                            </Field>
                            <Button type="button" size="sm" variant="outline" className={OUTLINE} onClick={() => void saveSheet("serial-numbers.xlsx", [["Serial number", "Sale date"]])}><Download className="mr-1 h-4 w-4" />Empty sheet to fill in</Button>
                            {file && <p className="text-sm text-gray-300">{file.name}: {count(file.entries.length, "serial number")} read.</p>}
                            {file && file.errors.length > 0 && <Problem>{file.errors.slice(0, 5).join(" ")}{file.errors.length > 5 ? ` And ${file.errors.length - 5} more rows.` : ""} Correct the file and choose it again.</Problem>}
                        </div>
                    )}
                    {source === "generated" && (
                        <div className="grid gap-4 md:grid-cols-3">
                            <Field id="bw-entry-prefix" label="Serial numbers start with"><Input id="bw-entry-prefix" required maxLength={40} value={prefix} onChange={(e) => change(setPrefix)(e.target.value)} placeholder="ZI-PS-" className={`${INPUT} font-mono`} /></Field>
                            <Field id="bw-entry-digits" label="Digits in the number"><Input id="bw-entry-digits" type="number" required min={3} max={12} value={digits} onChange={(e) => change(setDigits)(e.target.value)} className={INPUT} /></Field>
                            <Field id="bw-entry-quantity" label="How many units" hint="Numbering continues after the last one used."><Input id="bw-entry-quantity" type="number" required min={1} max={5000} value={quantity} onChange={(e) => change(setQuantity)(e.target.value)} className={INPUT} /></Field>
                        </div>
                    )}
                    {!checked && <Button type="submit" disabled={busy} className={PRIMARY}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check</Button>}
                </form>

                {errors.length > 0 && <Problem>{errors.slice(0, 5).join(" ")}</Problem>}

                {preview && (
                    <div className="space-y-3 rounded-md border border-gray-600 bg-gray-900/40 p-4 text-sm text-gray-200" aria-live="polite">
                        <p className="text-base font-semibold text-white">
                            {preview.count === 0 ? "Nothing new to save" : `${count(preview.count, "new serial number")}: ${preview.first}${preview.count > 1 ? ` to ${preview.last}` : ""}`}
                        </p>
                        {preview.warranty && (
                            <p>
                                {preview.warranty.warrantyMonths === 0 ? "This product has no warranty." : preview.warranty.startRule === "sale"
                                    ? `Warranty ${monthsLabel(preview.warranty.warrantyMonths)} from the sale date. Without a sale date, until ${dayLabel(preview.warranty.extraThrough ?? preview.warranty.coveredThrough)}.`
                                    : `Warranty ${monthsLabel(preview.warranty.warrantyMonths)} from manufacturing, until ${dayLabel(preview.warranty.coveredThrough)}.`}
                            </p>
                        )}
                        {preview.repeatedCount > 0 && <p className="text-yellow-300">{count(preview.repeatedCount, "serial number was", "serial numbers were")} entered twice and {preview.repeatedCount === 1 ? "is" : "are"} counted once.</p>}
                        {preview.existingCount > 0 && <p className="text-yellow-300">{count(preview.existingCount, "serial number is", "serial numbers are")} already registered and will be left as {preview.existingCount === 1 ? "it is" : "they are"}: {preview.existing.slice(0, 10).join(", ")}{preview.existingCount > 10 ? " …" : ""}</p>}
                        {preview.invalidCount > 0 && (
                            <div className="text-red-300">
                                <p>{count(preview.invalidCount, "serial number")} can&apos;t be used. Correct {preview.invalidCount === 1 ? "it" : "them"} and check again:</p>
                                <ul className="ml-5 list-disc">{preview.invalid.slice(0, 10).map((row, i) => <li key={i}>{row.serial || "(empty)"}: {row.problem}</li>)}</ul>
                            </div>
                        )}
                        <div className="flex gap-2">
                            {preview.count > 0 && preview.invalidCount === 0 && <Button type="button" disabled={busy} className={PRIMARY} onClick={() => void save()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save {count(preview.count, "serial number")}</Button>}
                            <Button type="button" variant="outline" disabled={busy} className={OUTLINE} onClick={() => setChecked(null)}>Change the entry</Button>
                        </div>
                    </div>
                )}

                {saved && (
                    <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-green-600/50 bg-green-500/10 p-4 text-sm text-green-300">
                        <CheckCircle2 className="h-5 w-5" />
                        <span>{count(saved.batch.count, "serial number")} saved: {saved.batch.firstSerial}{saved.batch.count > 1 ? ` to ${saved.batch.lastSerial}` : ""}.{saved.skipped > 0 ? ` ${count(saved.skipped, "was", "were")} already registered.` : ""}</span>
                        <Button size="sm" variant="outline" className={OUTLINE} onClick={() => void downloadBatch(saved.batch).then((problem) => problem && setErrors([problem]))}><Download className="mr-1 h-4 w-4" />Download the list</Button>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
