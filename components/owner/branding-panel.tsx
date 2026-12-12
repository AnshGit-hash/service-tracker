"use client";

// components/owner/branding-panel.tsx
// Administration > Branding. Reads the current name and logo from GET /api/instance, saves with
// PUT /api/owner/settings/branding (multipart: firmName?, logo?). "Powered by SmartCare" follows the license and cannot be set here.
// If the save endpoint is not on the server yet, the form says so instead of pretending to save.

import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { Info, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { refreshBrand } from "@/components/branding/brand-store";
import { ownerRequest, useOwnerResource } from "./api";
import { FormRow } from "./form-row";
import { PanelError, PanelLoading, PanelUnavailable } from "./panel-states";
import { INPUT, PRIMARY_BTN } from "./styles";
import type { InstanceInfo } from "./types";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

export function BrandingPanel() {
    const { state, reload } = useOwnerResource<InstanceInfo>("/api/instance");
    return (
        <section aria-labelledby="branding-title" className="space-y-4">
            <div>
                <h2 id="branding-title" className="text-xl font-semibold text-white">Branding</h2>
                <p className="text-sm text-gray-400">Your firm&apos;s name and logo, shown in the header, on the sign-in page and on documents.</p>
            </div>
            {state.kind === "loading" && <PanelLoading label="Loading branding" />}
            {state.kind === "error" && <PanelError message={state.message} onRetry={reload} />}
            {state.kind === "unavailable" && <PanelUnavailable title="Branding is not available yet" />}
            {state.kind === "ready" && <BrandingForm instance={state.data} onSaved={reload} />}
        </section>
    );
}

function BrandingForm({ instance, onSaved }: { instance: InstanceInfo; onSaved: () => void }) {
    const { toast } = useToast();
    const [firmName, setFirmName] = useState(instance.firmName ?? "");
    const [logo, setLogo] = useState<File | null>(null);
    const [errors, setErrors] = useState<{ firmName?: string; logo?: string; form?: string }>({});
    const [busy, setBusy] = useState(false);
    const [notReady, setNotReady] = useState(false);

    const logoPreview = useMemo(() => (logo ? URL.createObjectURL(logo) : null), [logo]);
    useEffect(() => () => { if (logoPreview) URL.revokeObjectURL(logoPreview); }, [logoPreview]);

    const onLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0] ?? null;
        if (file && !LOGO_TYPES.includes(file.type)) return setErrors({ logo: "Use a PNG, JPG, WebP or SVG image." });
        if (file && file.size > MAX_LOGO_BYTES) return setErrors({ logo: "The logo must be 2 MB or smaller." });
        setErrors({});
        setLogo(file);
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!firmName.trim()) return setErrors({ firmName: "Enter your firm's name." });
        const body = new FormData();
        body.set("firmName", firmName.trim());
        if (logo) body.set("logo", logo);
        setErrors({});
        setBusy(true);
        const result = await ownerRequest("PUT", "/api/owner/settings/branding", body);
        setBusy(false);
        if (result.ok) {
            toast({ title: "Branding saved" });
            refreshBrand(); // header, sign-in page and tab title pick up the new name and logo
            setLogo(null);
            onSaved();
        } else if (result.unavailable) {
            setNotReady(true);
        } else {
            setErrors({ form: result.message });
        }
    };

    const shownLogo = logoPreview ?? instance.logoUrl ?? null;
    const name = firmName.trim() || instance.firmName || "Your firm";

    return (
        <div className="grid gap-6 lg:grid-cols-2">
            <Card className="bg-gray-800 border-gray-700">
                <CardContent className="pt-6">
                    <form onSubmit={submit} className="space-y-4" noValidate>
                        {notReady && <PanelUnavailable title="Saving branding is not available yet" />}
                        {errors.form && <p role="alert" className="text-sm text-red-400">{errors.form}</p>}
                        <FormRow id="brand-name" label="Firm name" error={errors.firmName}>
                            <Input id="brand-name" value={firmName} onChange={(e) => setFirmName(e.target.value)} className={INPUT} aria-invalid={!!errors.firmName} />
                        </FormRow>
                        <FormRow id="brand-logo" label="Logo" error={errors.logo} hint="PNG, JPG, WebP or SVG, up to 2 MB.">
                            <Input id="brand-logo" type="file" accept={LOGO_TYPES.join(",")} onChange={onLogo} className={INPUT} aria-invalid={!!errors.logo} />
                        </FormRow>
                        <Button type="submit" disabled={busy || notReady} className={PRIMARY_BTN}><Save className="h-4 w-4 mr-2" aria-hidden="true" />{busy ? "Saving..." : "Save branding"}</Button>
                    </form>
                </CardContent>
            </Card>

            <div className="space-y-4">
                <Card className="bg-gray-800 border-gray-700" aria-label="Preview">
                    <CardHeader><CardTitle className="text-white text-base">Preview</CardTitle><CardDescription className="text-gray-400">How your header looks.</CardDescription></CardHeader>
                    <CardContent>
                        <div className="flex items-center gap-3 rounded-md bg-gray-900 border border-gray-700 p-4">
                            {shownLogo ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={shownLogo} alt={`${name} logo`} className="h-10 w-10 rounded object-contain bg-white/5" />
                            ) : (
                                <div aria-hidden="true" className="h-10 w-10 rounded bg-red-600 text-white flex items-center justify-center font-semibold">{name.slice(0, 1).toUpperCase()}</div>
                            )}
                            <div>
                                <p className="text-white font-semibold">{name}</p>
                                {instance.poweredBy && <p className="text-xs text-gray-400">Powered by SmartCare</p>}
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <div className="flex items-start gap-3 rounded-md border border-blue-800 bg-blue-950/40 p-3 text-sm text-blue-100" data-testid="powered-by-note">
                    <Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <p>{instance.poweredBy ? "\"Powered by SmartCare\" is part of your license. Ask SmartCare if you want to remove it." : "Your license removes \"Powered by SmartCare\"."}</p>
                </div>
            </div>
        </div>
    );
}
