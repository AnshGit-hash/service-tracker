"use client";

// components/auth/forced-password-change.tsx
// The screen a user sees until they set their own password (login says mustChangePassword, or an API answered
// PASSWORD_CHANGE_REQUIRED). AuthProvider renders it instead of the whole app, so there is no other navigation: the only
// other action is "Sign out". Used for firm admins the owner created or reset, and any account flagged the same way.

import type React from "react";
import { useId, useState } from "react";
import { KeyRound, Loader2, LogOut } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { submitPasswordChange, type ChangePasswordResult } from "./change-password-api";
import { passwordPolicyFor, validatePasswordChange, type PasswordPolicy } from "./password-policy";

export interface ForcedPasswordChangeProps {
    role?: string | null;
    name?: string | null;
    /** Called after the server accepted the new password. */
    onChanged: () => void;
    onSignOut: () => void;
    /** Overrides the policy (tests, previews). Default: from role and build edition. */
    policy?: PasswordPolicy;
    /** Overrides the API call (tests). */
    submit?: (input: { currentPassword: string; newPassword: string }) => Promise<ChangePasswordResult>;
}

type Errors = Partial<Record<"currentPassword" | "newPassword" | "confirmPassword" | "form", string>>;

export function ForcedPasswordChange({ role, name, onChanged, onSignOut, policy, submit = submitPasswordChange }: ForcedPasswordChangeProps) {
    const rule = policy ?? passwordPolicyFor(role);
    const ids = { current: useId(), next: useId(), confirm: useId(), hint: useId() };
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [errors, setErrors] = useState<Errors>({});
    const [busy, setBusy] = useState(false);

    const onSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const found = validatePasswordChange({ currentPassword, newPassword, confirmPassword }, rule);
        if (Object.keys(found).length) {
            setErrors(found);
            return;
        }
        setErrors({});
        setBusy(true);
        const result = await submit({ currentPassword, newPassword });
        setBusy(false);
        if (result.ok) {
            onChanged();
            return;
        }
        setErrors(result.field ? { [result.field]: result.message } : { form: result.message });
    };

    return (
        <main className="min-h-screen bg-gray-900 flex items-center justify-center p-4" data-testid="forced-password-change">
            <Card className="w-full max-w-md bg-gray-800 border-gray-700">
                <CardHeader className="text-center">
                    <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-red-600/20" aria-hidden="true">
                        <KeyRound className="h-6 w-6 text-red-500" />
                    </div>
                    <CardTitle className="text-2xl text-white">Set a new password</CardTitle>
                    <CardDescription className="text-gray-300">
                        {name ? `Hello ${name}. ` : ""}You are signed in with a temporary password. Choose your own to continue.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <form onSubmit={onSubmit} className="space-y-4" noValidate>
                        {errors.form && (
                            <Alert variant="destructive" className="bg-red-950/40 border-red-600/50 text-red-200">
                                <AlertTitle>Password not changed</AlertTitle>
                                <AlertDescription className="text-red-200">{errors.form}</AlertDescription>
                            </Alert>
                        )}
                        <Field id={ids.current} label="Temporary password" error={errors.currentPassword}>
                            <Input
                                id={ids.current} type="password" autoComplete="current-password" value={currentPassword}
                                onChange={(e) => setCurrentPassword(e.target.value)} className="bg-gray-700 border-gray-600 text-white"
                                aria-invalid={!!errors.currentPassword} aria-describedby={errors.currentPassword ? `${ids.current}-error` : undefined}
                            />
                        </Field>
                        <Field id={ids.next} label="New password" error={errors.newPassword} hint={rule.hint} hintId={ids.hint}>
                            <Input
                                id={ids.next} type="password" autoComplete="new-password" value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)} className="bg-gray-700 border-gray-600 text-white"
                                aria-invalid={!!errors.newPassword} aria-describedby={`${ids.hint}${errors.newPassword ? ` ${ids.next}-error` : ""}`}
                            />
                        </Field>
                        <Field id={ids.confirm} label="Confirm new password" error={errors.confirmPassword}>
                            <Input
                                id={ids.confirm} type="password" autoComplete="new-password" value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)} className="bg-gray-700 border-gray-600 text-white"
                                aria-invalid={!!errors.confirmPassword} aria-describedby={errors.confirmPassword ? `${ids.confirm}-error` : undefined}
                            />
                        </Field>
                        <Button type="submit" disabled={busy} className="w-full bg-red-600 hover:bg-red-700 text-white">
                            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : null}
                            {busy ? "Saving..." : "Change password"}
                        </Button>
                    </form>
                    <div className="mt-4 text-center">
                        <Button type="button" variant="ghost" onClick={onSignOut} className="text-gray-300 hover:text-white hover:bg-gray-700">
                            <LogOut className="h-4 w-4 mr-2" aria-hidden="true" />
                            Sign out
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </main>
    );
}

function Field({ id, label, error, hint, hintId, children }: { id: string; label: string; error?: string; hint?: string; hintId?: string; children: React.ReactNode }) {
    return (
        <div className="space-y-2">
            <Label htmlFor={id} className="text-white">{label}</Label>
            {children}
            {hint && <p id={hintId} className="text-xs text-gray-400">{hint}</p>}
            {error && <p id={`${id}-error`} role="alert" className="text-sm text-red-400">{error}</p>}
        </div>
    );
}
