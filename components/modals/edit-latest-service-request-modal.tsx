// components/modals/edit-latest-service-request-modal.tsx
"use client"

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { EditServiceRequestModal } from "@/components/modals/edit-service-request-modal";
import { useToast } from "@/hooks/use-toast";
import type { ServiceRequest } from "@/lib/types";

interface EditLatestServiceRequestModalProps {
    /** The row from the list. Only its id is used. */
    service: { id: string };
    onClose: () => void;
    onSubmit: () => void;
}

/**
 * Edit RMA on the service request as the server has it now. The form sends every unit back whole, so a
 * form filled in from an old list row would take off a damage mark that a repair entry has set since.
 */
export function EditLatestServiceRequestModal({ service, onClose, onSubmit }: EditLatestServiceRequestModalProps) {
    const { toast } = useToast();
    const [latest, setLatest] = useState<ServiceRequest | null>(null);
    const serviceId = service.id;
    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            try {
                const response = await fetch(`/api/employee/service-requests/${serviceId}`, { signal: controller.signal, cache: "no-store" });
                const data = await response.json().catch(() => null);
                if (!response.ok || !Array.isArray(data?.servicedProducts)) throw new Error(data?.error || "The service request could not be loaded.");
                if (!controller.signal.aborted) setLatest(data);
            } catch (error: any) {
                if (controller.signal.aborted) return;
                toast({ title: "Cannot edit now", description: error?.message || "The service request could not be loaded.", variant: "destructive" });
                onCloseRef.current();
            }
        };
        load();
        return () => controller.abort();
        // Loaded once: loading it again would drop what has been typed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serviceId]);

    if (latest) return <EditServiceRequestModal service={latest as any} onClose={onClose} onSubmit={onSubmit} />;
    return (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Loader2 className="h-8 w-8 animate-spin text-gray-300" aria-label="Loading the service request" />
        </div>
    );
}
