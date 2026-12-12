"use client";

// components/owner/firm-admins-panel.tsx
// Administration > Firm admins. List, add, edit, switch on/off, reset password. Owner only, single-firm only
// (GET/POST /api/owner/admins, PUT /api/owner/admins/[id], PUT .../[id]/status, PUT .../[id]/password).
// Created or reset admins get a temporary password and must change it at their first sign-in.

import type React from "react";
import { useState } from "react";
import { KeyRound, Pencil, Plus, Power, UserCog } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { FIRM_ADMIN_PASSWORD_POLICY } from "@/components/auth/password-policy";
import { ownerRequest, useOwnerResource } from "./api";
import { FormRow } from "./form-row";
import { formatDate, validateAdminForm, validateResetPassword, type AdminFormInput } from "./logic";
import { PanelEmpty, PanelError, PanelLoading, PanelUnavailable } from "./panel-states";
import { DIALOG, INPUT, OFF_BADGE, OK_BADGE, OUTLINE_BTN, PRIMARY_BTN, WARN_BADGE } from "./styles";
import type { OwnerAdmin } from "./types";

type Editing = { mode: "add" } | { mode: "edit"; admin: OwnerAdmin } | null;

export function FirmAdminsPanel() {
    const { toast } = useToast();
    const { state, reload } = useOwnerResource<OwnerAdmin[]>("/api/owner/admins");
    const [editing, setEditing] = useState<Editing>(null);
    const [resetting, setResetting] = useState<OwnerAdmin | null>(null);
    const [toggling, setToggling] = useState<OwnerAdmin | null>(null);

    const confirmToggle = async () => {
        if (!toggling) return;
        const next = toggling.status === "active" ? "inactive" : "active";
        const result = await ownerRequest("PUT", `/api/owner/admins/${toggling.id}/status`, { status: next });
        setToggling(null);
        if (result.ok) {
            toast({ title: next === "active" ? "Firm admin switched on" : "Firm admin switched off", description: toggling.name });
            reload();
        } else {
            toast({ title: "Could not change the status", description: result.message, variant: "destructive" });
        }
    };

    return (
        <section aria-labelledby="firm-admins-title" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h2 id="firm-admins-title" className="text-xl font-semibold text-white">Firm admins</h2>
                    <p className="text-sm text-gray-400">People who run the firm day to day. They can do everything except manage other admins and settings.</p>
                </div>
                <Button onClick={() => setEditing({ mode: "add" })} className={PRIMARY_BTN} disabled={state.kind !== "ready"}>
                    <Plus className="h-4 w-4 mr-2" aria-hidden="true" />Add firm admin
                </Button>
            </div>

            {state.kind === "loading" && <PanelLoading label="Loading firm admins" />}
            {state.kind === "error" && <PanelError message={state.message} onRetry={reload} />}
            {state.kind === "unavailable" && <PanelUnavailable title="Firm admins are not available yet" />}
            {state.kind === "ready" && (
                state.data.length === 0 ? (
                    <PanelEmpty>No firm admins yet. Add one to share the work.</PanelEmpty>
                ) : (
                    <Card className="bg-gray-800 border-gray-700">
                        <CardContent className="p-0 overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-gray-700 hover:bg-transparent">
                                        <TableHead className="text-white">Name</TableHead>
                                        <TableHead className="text-white">Username</TableHead>
                                        <TableHead className="text-white">Mobile</TableHead>
                                        <TableHead className="text-white">Status</TableHead>
                                        <TableHead className="text-white text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {state.data.map((admin) => (
                                        <TableRow key={admin.id} className="border-gray-700 hover:bg-gray-700/40">
                                            <TableCell className="text-white">
                                                <div className="font-medium">{admin.name}</div>
                                                {admin.createdAt && <div className="text-xs text-gray-500">Added {formatDate(admin.createdAt)}</div>}
                                            </TableCell>
                                            <TableCell className="text-gray-300 break-all">{admin.email}</TableCell>
                                            <TableCell className="text-gray-300 font-mono">{admin.phone}</TableCell>
                                            <TableCell>
                                                <div className="flex flex-wrap gap-1">
                                                    <Badge variant="outline" className={admin.status === "active" ? OK_BADGE : OFF_BADGE}>{admin.status === "active" ? "Active" : "Switched off"}</Badge>
                                                    {admin.mustChangePassword && <Badge variant="outline" className={WARN_BADGE}>Temporary password</Badge>}
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex justify-end gap-1">
                                                    <Button variant="ghost" size="icon" aria-label={`Edit ${admin.name}`} title="Edit" onClick={() => setEditing({ mode: "edit", admin })} className="text-gray-300 hover:text-white hover:bg-gray-700"><Pencil className="h-4 w-4" /></Button>
                                                    <Button variant="ghost" size="icon" aria-label={`Reset password for ${admin.name}`} title="Reset password" onClick={() => setResetting(admin)} className="text-gray-300 hover:text-white hover:bg-gray-700"><KeyRound className="h-4 w-4" /></Button>
                                                    <Button variant="ghost" size="icon" aria-label={admin.status === "active" ? `Switch off ${admin.name}` : `Switch on ${admin.name}`} title={admin.status === "active" ? "Switch off" : "Switch on"} onClick={() => setToggling(admin)} className="text-gray-300 hover:text-white hover:bg-gray-700"><Power className="h-4 w-4" /></Button>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                )
            )}

            {editing && <AdminFormDialog editing={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
            {resetting && <ResetPasswordDialog admin={resetting} onClose={() => setResetting(null)} />}

            <AlertDialog open={!!toggling} onOpenChange={(open) => !open && setToggling(null)}>
                <AlertDialogContent className={DIALOG}>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{toggling?.status === "active" ? "Switch off this firm admin?" : "Switch on this firm admin?"}</AlertDialogTitle>
                        <AlertDialogDescription className="text-gray-300">
                            {toggling?.status === "active"
                                ? `${toggling?.name} will not be able to sign in until you switch them on again. Their records stay as they are.`
                                : `${toggling?.name} will be able to sign in again.`}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className={OUTLINE_BTN}>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={confirmToggle} className={PRIMARY_BTN}>{toggling?.status === "active" ? "Switch off" : "Switch on"}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    );
}

function AdminFormDialog({ editing, onClose, onSaved }: { editing: NonNullable<Editing>; onClose: () => void; onSaved: () => void }) {
    const { toast } = useToast();
    const adding = editing.mode === "add";
    const admin = editing.mode === "edit" ? editing.admin : null;
    const [form, setForm] = useState<AdminFormInput>({ name: admin?.name ?? "", email: admin?.email ?? "", phone: admin?.phone ?? "", password: "" });
    const [errors, setErrors] = useState<Partial<Record<keyof AdminFormInput | "form", string>>>({});
    const [busy, setBusy] = useState(false);
    const set = (k: keyof AdminFormInput) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const found = validateAdminForm(form, adding);
        if (Object.keys(found).length) {
            setErrors(found);
            return;
        }
        setErrors({});
        setBusy(true);
        const body = adding ? { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(), password: form.password } : { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() };
        const result = adding ? await ownerRequest("POST", "/api/owner/admins", body) : await ownerRequest("PUT", `/api/owner/admins/${admin!.id}`, body);
        setBusy(false);
        if (result.ok) {
            toast({ title: adding ? "Firm admin added" : "Firm admin updated", description: adding ? "They must choose their own password when they first sign in." : form.name });
            onSaved();
            return;
        }
        setErrors(result.fields ?? { form: result.message });
    };

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className={`${DIALOG} max-w-lg`}>
                <DialogHeader>
                    <DialogTitle>{adding ? "Add firm admin" : "Edit firm admin"}</DialogTitle>
                    <DialogDescription className="text-gray-300">
                        {adding ? "Choose a temporary password and tell them. They will be asked to set their own when they sign in." : "Change their details. To change the password, use Reset password."}
                    </DialogDescription>
                </DialogHeader>
                <form onSubmit={submit} className="space-y-4" noValidate>
                    {errors.form && <p role="alert" className="text-sm text-red-400">{errors.form}</p>}
                    <FormRow id="fa-name" label="Name" error={errors.name}><Input id="fa-name" value={form.name} onChange={set("name")} className={INPUT} autoComplete="off" aria-invalid={!!errors.name} /></FormRow>
                    <FormRow id="fa-email" label="Username or email" error={errors.email}><Input id="fa-email" value={form.email} onChange={set("email")} className={INPUT} autoComplete="off" aria-invalid={!!errors.email} /></FormRow>
                    <FormRow id="fa-phone" label="Mobile number" error={errors.phone}><Input id="fa-phone" type="tel" value={form.phone} onChange={set("phone")} className={INPUT} autoComplete="off" aria-invalid={!!errors.phone} /></FormRow>
                    {adding && (
                        <FormRow id="fa-password" label="Temporary password" error={errors.password} hint={FIRM_ADMIN_PASSWORD_POLICY.hint}>
                            <Input id="fa-password" type="password" value={form.password} onChange={set("password")} className={INPUT} autoComplete="new-password" aria-invalid={!!errors.password} />
                        </FormRow>
                    )}
                    <DialogFooter className="gap-2 sm:gap-2">
                        <Button type="button" variant="outline" onClick={onClose} className={OUTLINE_BTN}>Cancel</Button>
                        <Button type="submit" disabled={busy} className={PRIMARY_BTN}><UserCog className="h-4 w-4 mr-2" aria-hidden="true" />{busy ? "Saving..." : adding ? "Add firm admin" : "Save changes"}</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

function ResetPasswordDialog({ admin, onClose }: { admin: OwnerAdmin; onClose: () => void }) {
    const { toast } = useToast();
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        const problem = validateResetPassword(password);
        if (problem) {
            setError(problem);
            return;
        }
        setError(null);
        setBusy(true);
        const result = await ownerRequest("PUT", `/api/owner/admins/${admin.id}/password`, { password });
        setBusy(false);
        if (result.ok) {
            toast({ title: "Password reset", description: `${admin.name} must choose a new password when they next sign in.` });
            onClose();
        } else {
            setError(result.fields?.password ?? result.message);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className={`${DIALOG} max-w-md`}>
                <DialogHeader>
                    <DialogTitle>Reset password</DialogTitle>
                    <DialogDescription className="text-gray-300">Set a temporary password for {admin.name}. They will be asked to choose their own at their next sign-in.</DialogDescription>
                </DialogHeader>
                <form onSubmit={submit} className="space-y-4" noValidate>
                    <FormRow id="fa-reset" label="Temporary password" error={error ?? undefined} hint={FIRM_ADMIN_PASSWORD_POLICY.hint}>
                        <Input id="fa-reset" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={INPUT} autoComplete="new-password" aria-invalid={!!error} />
                    </FormRow>
                    <DialogFooter className="gap-2 sm:gap-2">
                        <Button type="button" variant="outline" onClick={onClose} className={OUTLINE_BTN}>Cancel</Button>
                        <Button type="submit" disabled={busy} className={PRIMARY_BTN}>{busy ? "Saving..." : "Reset password"}</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
