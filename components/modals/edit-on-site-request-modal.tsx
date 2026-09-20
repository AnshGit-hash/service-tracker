"use client"

import { OnSiteTicketFormModal } from "@/components/modals/on-site-ticket-form-modal"

interface EditOnSiteRequestModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
}

export function EditOnSiteRequestModal({ request, onClose, onSubmit }: EditOnSiteRequestModalProps) {
    return <OnSiteTicketFormModal mode="edit" request={request} onClose={onClose} onSubmit={onSubmit} />;
}
