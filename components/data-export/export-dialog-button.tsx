"use client";

// components/data-export/export-dialog-button.tsx
// Header button for the firm-admin dashboard (so owner and firm admin both have it): opens the export panel in a dialog.

import { PackageOpen } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DataExportPanel } from "./data-export-panel";
import { canExportData } from "./logic";

export function ExportDialogButton() {
    const { user } = useAuth();
    if (!canExportData(user?.role)) return null;
    return (
        <Dialog>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="border-gray-600 text-gray-300 hover:text-white hover:bg-gray-700">
                    <PackageOpen className="h-4 w-4 mr-2" aria-hidden="true" />Export data
                </Button>
            </DialogTrigger>
            <DialogContent className="bg-gray-900 border-gray-700 text-white max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="sr-only">Export all my data</DialogTitle>
                    <DialogDescription className="sr-only">Start a full export and download it when it is ready.</DialogDescription>
                </DialogHeader>
                <DataExportPanel />
            </DialogContent>
        </Dialog>
    );
}
