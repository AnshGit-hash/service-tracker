"use client"

import { useState } from "react"
import { UserCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { contactByPhone, isValidPhone10, sameContactPhone } from "@/lib/utils/phone"

export interface PickedContact {
  _id: string
  name: string
  phone: string
  email: string
  address: string
  type: "customer" | "dealer"
}

type SaveResult = { contact: PickedContact } | { contact: null; error: string; existing?: PickedContact }

/** Saves a new contact. When it cannot be saved, says why, and which contact already has the number if that is the reason. */
export async function saveNewContact(details: Omit<PickedContact, "_id">): Promise<SaveResult> {
  const res = await fetch("/api/firm-admin/contacts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(details),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?._id) return { contact: body }
  return { contact: null, error: body?.error || `The contact could not be saved (error ${res.status}). Please try again.`, existing: body?.existing }
}

/**
 * The contact that already has the number being typed for a new one, or null: from the loaded list as soon as the number is
 * complete, or from the server's answer (`setTaken`), which knows better than a list loaded earlier.
 */
export function useExistingContact(contacts: PickedContact[], phone: string, creating: boolean) {
  const [taken, setTaken] = useState<PickedContact | null>(null)
  if (!creating) return { existing: null, setTaken }
  if (taken && sameContactPhone(taken.phone, phone)) return { existing: taken, setTaken }
  return { existing: (isValidPhone10(phone) && contactByPhone(contacts, phone)) || null, setTaken }
}

export function ExistingContactNotice({ contact, onUse }: { contact: PickedContact; onUse: (contact: PickedContact) => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-yellow-700/50 bg-yellow-900/20 p-4">
      <p className="min-w-0 break-words text-sm text-yellow-200">
        This number is already saved as <span className="font-semibold">{contact.name}</span> ({contact.phone}, {contact.type}).
      </p>
      <Button type="button" onClick={() => onUse(contact)} className="bg-yellow-600 text-white hover:bg-yellow-700">
        <UserCheck className="mr-2 h-4 w-4" /> Use this contact
      </Button>
    </div>
  )
}
