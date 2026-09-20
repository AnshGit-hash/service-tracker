"use client"

import { OnSiteTicketFormModal } from "@/components/modals/on-site-ticket-form-modal"

interface CreateOnSiteRequestModalProps {
    onClose: () => void;
    onSubmit: () => void;
}

export function CreateOnSiteRequestModal({ onClose, onSubmit }: CreateOnSiteRequestModalProps) {
    return <OnSiteTicketFormModal mode="create" onClose={onClose} onSubmit={onSubmit} />;
}
