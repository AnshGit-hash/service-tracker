"use client";

import type React from "react";
import { Label } from "@/components/ui/label";

export function FormRow({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
    return (
        <div className="space-y-2">
            <Label htmlFor={id} className="text-white">{label}</Label>
            {children}
            {hint && <p className="text-xs text-gray-400">{hint}</p>}
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        </div>
    );
}
