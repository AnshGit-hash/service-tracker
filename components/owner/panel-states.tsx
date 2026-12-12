"use client";

// components/owner/panel-states.tsx
// The shared non-data states of the Administration panels: loading skeleton, error with retry, "Coming in this release" and empty.

import type React from "react";
import { AlertTriangle, Clock, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function PanelLoading({ label = "Loading" }: { label?: string }) {
    return (
        <div role="status" aria-label={label} className="space-y-3" data-testid="panel-loading">
            <Skeleton className="h-10 w-full bg-gray-700" />
            <Skeleton className="h-10 w-full bg-gray-700" />
            <Skeleton className="h-10 w-3/4 bg-gray-700" />
        </div>
    );
}

export function PanelError({ message, onRetry }: { message: string; onRetry?: () => void }) {
    return (
        <Card className="bg-gray-800 border-red-600/50" data-testid="panel-error">
            <CardContent className="flex flex-col sm:flex-row sm:items-center gap-3 py-6">
                <AlertTriangle className="h-5 w-5 text-red-400 shrink-0" aria-hidden="true" />
                <p role="alert" className="text-sm text-red-200 flex-1">{message || "Could not load this. Try again."}</p>
                {onRetry && (
                    <Button variant="outline" size="sm" onClick={onRetry} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">
                        Try again
                    </Button>
                )}
            </CardContent>
        </Card>
    );
}

/** The endpoint is not on this server yet. Says so plainly and shows nothing else. */
export function PanelUnavailable({ title, children }: { title: string; children?: React.ReactNode }) {
    return (
        <Card className="bg-gray-800 border-gray-700" data-testid="panel-unavailable">
            <CardContent className="flex items-start gap-3 py-6">
                <Clock className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                    <p className="text-white font-medium">{title}</p>
                    <p className="text-sm text-gray-300">{children ?? "Coming in this release."}</p>
                </div>
            </CardContent>
        </Card>
    );
}

export function PanelEmpty({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-gray-400" data-testid="panel-empty">
            <Inbox className="h-6 w-6" aria-hidden="true" />
            <p className="text-sm">{children}</p>
        </div>
    );
}
