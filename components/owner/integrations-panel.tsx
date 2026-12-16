"use client";

// components/owner/integrations-panel.tsx
// Administration > Integrations: WhatsApp, email, file storage, each with a Test button.
// GET /api/owner/settings/integrations (never returns secrets), PUT .../{whatsapp|email}, POST .../{whatsapp|email|storage}/test.
// If the endpoints are not on the server yet the panel says "Coming in this release" and shows nothing invented.

import type React from "react";
import { useState } from "react";
import { CheckCircle2, Loader2, Plug, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { ownerRequest, useOwnerResource } from "./api";
import { FormRow } from "./form-row";
import { connectionState, effectiveSecure, emailSaveBody } from "./logic";
import { PanelError, PanelLoading, PanelUnavailable } from "./panel-states";
import { INPUT, OK_BADGE, OUTLINE_BTN, PRIMARY_BTN, WARN_BADGE } from "./styles";
import type { IntegrationsStatus, TestResult } from "./types";

/** Saved, non-secret email values to pre-fill. The password is never returned. */
export function emailValues(e: IntegrationsStatus["email"]): Record<string, string> {
    return { host: e.host ?? "", port: e.port ? String(e.port) : "", user: e.user ?? "", from: e.from ?? "" };
}

const BASE = "/api/owner/settings/integrations";

interface FieldDef { name: string; label: string; secret?: boolean; type?: string; placeholder?: string }

const WHATSAPP_FIELDS: FieldDef[] = [
    { name: "phoneNumberId", label: "Phone number ID" },
    { name: "businessAccountId", label: "Business account ID" },
    { name: "accessToken", label: "Access token", secret: true },
    { name: "appSecret", label: "App secret", secret: true },
    { name: "verifyToken", label: "Verify token", secret: true },
];
const EMAIL_FIELDS: FieldDef[] = [
    { name: "host", label: "Mail server" },
    { name: "port", label: "Port", type: "number", placeholder: "587" },
    { name: "user", label: "Username" },
    { name: "password", label: "Password", secret: true },
    { name: "from", label: "Send from", placeholder: "service@yourfirm.example" },
];

export function IntegrationsPanel() {
    const { state, reload } = useOwnerResource<IntegrationsStatus>(BASE);
    return (
        <section aria-labelledby="integrations-title" className="space-y-4">
            <div>
                <h2 id="integrations-title" className="text-xl font-semibold text-white">Integrations</h2>
                <p className="text-sm text-gray-400">Connect the services your firm uses. Saved secrets are never shown again; leave a secret blank to keep it.</p>
            </div>
            {state.kind === "loading" && <PanelLoading label="Loading integrations" />}
            {state.kind === "error" && <PanelError message={state.message} onRetry={reload} />}
            {state.kind === "unavailable" && <PanelUnavailable title="Integrations are not available yet" />}
            {state.kind === "ready" && (
                <div className="grid gap-4 lg:grid-cols-2">
                    <ConnectionCard
                        id="whatsapp" title="WhatsApp Business" description="Sends status messages and sign-in codes." fields={WHATSAPP_FIELDS}
                        status={connectionState(state.data, "whatsapp")} summary={state.data.whatsapp.configured ? `Phone number ID ${state.data.whatsapp.phoneNumberId ?? ""}${state.data.whatsapp.tokenLast4 ? `, token ending ${state.data.whatsapp.tokenLast4}` : ""}` : undefined}
                        values={{ phoneNumberId: state.data.whatsapp.phoneNumberId ?? "" }} testRecipientLabel="Send a test message to (mobile number)" onSaved={reload}
                    />
                    <ConnectionCard
                        id="email" title="Email" description="Sends reports and notices from your own mail server." fields={EMAIL_FIELDS}
                        status={connectionState(state.data, "email")} summary={state.data.email.configured ? `${state.data.email.host ?? ""}${state.data.email.from ? `, from ${state.data.email.from}` : ""}` : undefined}
                        values={emailValues(state.data.email)} savedSecure={state.data.email.secure ?? null} savedPort={state.data.email.port ?? null} testRecipientLabel="Send a test email to" onSaved={reload}
                    />
                    <ConnectionCard
                        id="storage" title="File storage" description="Where photos, PDFs and logos are kept. Set when the system was installed."
                        status={connectionState(state.data, "storage")} summary={state.data.storage.publicUrl} readOnly onSaved={reload}
                    />
                </div>
            )}
        </section>
    );
}

interface CardProps {
    id: "whatsapp" | "email" | "storage";
    title: string;
    description: string;
    fields?: FieldDef[];
    status: "connected" | "setup-needed";
    summary?: string;
    values?: Record<string, string>;
    readOnly?: boolean;
    testRecipientLabel?: string;
    /** Email only: the saved secure flag (null when never set) and port, to show what the server would use. */
    savedSecure?: boolean | null;
    savedPort?: number | null;
    onSaved: () => void;
}

function ConnectionCard({ id, title, description, fields = [], status, summary, values = {}, readOnly, testRecipientLabel, savedSecure, savedPort, onSaved }: CardProps) {
    const { toast } = useToast();
    const [form, setForm] = useState<Record<string, string>>(() => ({ ...values }));
    const [to, setTo] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [test, setTest] = useState<TestResult | null>(null);
    const [missing, setMissing] = useState(false);
    const hasSecure = id === "email";
    // Click wins; else a newly typed port decides (465 -> on); else the saved value; else 465 -> on.
    const [secureChoice, setSecureChoice] = useState<boolean | null>(null);
    const typedPort = Number((form.port ?? "").trim());
    const secure = secureChoice ?? effectiveSecure(savedSecure, savedPort, typedPort > 0 ? typedPort : null);
    const set = (name: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [name]: e.target.value }));

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        // Only send what was typed: secrets the server holds stay as they are.
        const body: Record<string, unknown> = {};
        for (const f of fields) {
            const v = (form[f.name] ?? "").trim();
            if (v) body[f.name] = f.type === "number" ? Number(v) : v;
        }
        if (status === "setup-needed") {
            const lacking = fields.filter((f) => !(form[f.name] ?? "").trim()).map((f) => f.label);
            if (lacking.length) return setError(`Fill in: ${lacking.join(", ")}.`);
        }
        setError(null);
        setSaving(true);
        const result = await ownerRequest("PUT", `${BASE}/${id}`, hasSecure ? emailSaveBody(body, secure) : body);
        setSaving(false);
        if (result.ok) {
            toast({ title: `${title} saved` });
            setSecureChoice(null);
            setTest(null);
            onSaved();
        } else if (result.unavailable) setMissing(true);
        else setError(result.fields ? Object.values(result.fields).join(" ") : result.message);
    };

    const runTest = async () => {
        setTesting(true);
        setTest(null);
        const result = await ownerRequest<TestResult>("POST", `${BASE}/${id}/test`, to.trim() ? { to: to.trim() } : {});
        setTesting(false);
        if (result.ok) setTest({ ok: !!result.data?.ok, detail: result.data?.detail ?? "" });
        else if (result.unavailable) setMissing(true);
        else setTest({ ok: false, detail: result.message });
    };

    return (
        <Card className="bg-gray-800 border-gray-700" data-testid={`integration-${id}`}>
            <CardHeader>
                <div className="flex items-start justify-between gap-2">
                    <div>
                        <CardTitle className="text-white text-base flex items-center gap-2"><Plug className="h-4 w-4 text-red-500" aria-hidden="true" />{title}</CardTitle>
                        <CardDescription className="text-gray-400">{description}</CardDescription>
                    </div>
                    <Badge variant="outline" className={status === "connected" ? OK_BADGE : WARN_BADGE}>{status === "connected" ? "Connected" : "Setup needed"}</Badge>
                </div>
            </CardHeader>
            <CardContent className="space-y-4">
                {summary && <p className="text-sm text-gray-300 break-all">{summary}</p>}
                {missing && <PanelUnavailable title="This action is not available yet" />}
                {fields.length > 0 && !readOnly && (
                    <form onSubmit={save} className="space-y-3" noValidate>
                        {fields.map((f) => (
                            <FormRow key={f.name} id={`${id}-${f.name}`} label={f.label}>
                                <Input
                                    id={`${id}-${f.name}`} type={f.secret ? "password" : f.type ?? "text"} value={form[f.name] ?? ""} onChange={set(f.name)}
                                    className={INPUT} autoComplete="off" placeholder={f.secret && status === "connected" ? "Saved. Leave blank to keep." : f.placeholder}
                                />
                            </FormRow>
                        ))}
                        {hasSecure && (
                            <div className="space-y-1">
                                <label htmlFor={`${id}-secure`} className="flex items-center gap-2 text-sm text-white">
                                    <input id={`${id}-secure`} type="checkbox" checked={secure} onChange={(e) => setSecureChoice(e.target.checked)} className="h-4 w-4 shrink-0" /> Use a secure connection (SSL/TLS)
                                </label>
                            </div>
                        )}
                        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
                        <Button type="submit" disabled={saving} className={PRIMARY_BTN}>{saving ? "Saving..." : "Save"}</Button>
                    </form>
                )}
                {testRecipientLabel && (
                    <FormRow id={`${id}-to`} label={testRecipientLabel}>
                        <Input id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value)} className={INPUT} autoComplete="off" />
                    </FormRow>
                )}
                <div className="flex flex-wrap items-center gap-3">
                    <Button type="button" variant="outline" onClick={runTest} disabled={testing} className={OUTLINE_BTN}>
                        {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : null}Test connection
                    </Button>
                    {test && (
                        <p role="status" className={`text-sm flex items-center gap-1 ${test.ok ? "text-green-400" : "text-red-400"}`}>
                            {test.ok ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <XCircle className="h-4 w-4" aria-hidden="true" />}
                            {test.detail || (test.ok ? "Connection works." : "The test failed.")}
                        </p>
                    )}
                </div>
            </CardContent>
        </Card>
    );
}
