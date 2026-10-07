"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { X, Loader2, MessageCircle, Check } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

type WhatsAppProvider = "meta" | "chatmitra"

interface WhatsAppSettingsModalProps {
    onClose: () => void
}

const PROVIDERS: { value: WhatsAppProvider; label: string; description: string }[] = [
    {
        value: "meta",
        label: "Meta Cloud API",
        description: "Sends directly through WhatsApp's official Cloud API. Current templates carry a firm-name header.",
    },
    {
        value: "chatmitra",
        label: "ChatMitra",
        description: "Sends through ChatMitra's WhatsApp Business API. Uses the older approved templates (no firm-name header).",
    },
]

export function WhatsAppSettingsModal({ onClose }: WhatsAppSettingsModalProps) {
    const { toast } = useToast()
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [provider, setProvider] = useState<WhatsAppProvider>("meta")

    useEffect(() => {
        const load = async () => {
            try {
                const res = await fetch("/api/master-admin/settings/whatsapp")
                if (res.ok) {
                    const data = await res.json()
                    setProvider(data.provider === "chatmitra" ? "chatmitra" : "meta")
                }
            } catch (e) {
                console.error(e)
            } finally {
                setLoading(false)
            }
        }
        load()
    }, [])

    const handleSelect = async (next: WhatsAppProvider) => {
        if (next === provider || saving) return
        setSaving(true)
        try {
            const res = await fetch("/api/master-admin/settings/whatsapp", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ provider: next }),
            })
            if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                throw new Error(data.error || "Failed to update WhatsApp provider.")
            }
            setProvider(next)
            toast({ title: "WhatsApp provider updated", description: `Now sending via ${next === "meta" ? "Meta Cloud API" : "ChatMitra"}.` })
        } catch (e: any) {
            toast({ title: "Error", description: e.message || "Failed to update WhatsApp provider.", variant: "destructive" })
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" onClick={onClose}>
            <Card className="w-full max-w-lg bg-gray-800 border-gray-700" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex items-center justify-between">
                        <div>
                            <CardTitle className="text-white flex items-center gap-2">
                                <MessageCircle className="h-5 w-5" />
                                WhatsApp Provider
                            </CardTitle>
                            <CardDescription className="text-gray-400">
                                Choose which service all WhatsApp messages (OTPs, RMA updates, on-site notifications, invoices) are sent through.
                            </CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="space-y-3">
                    {loading ? (
                        <div className="flex justify-center py-6">
                            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
                        </div>
                    ) : (
                        PROVIDERS.map((p) => (
                            <button
                                key={p.value}
                                type="button"
                                disabled={saving}
                                onClick={() => handleSelect(p.value)}
                                className={`w-full text-left p-4 rounded-lg border transition-colors disabled:opacity-60 ${
                                    provider === p.value
                                        ? "bg-red-900/40 border-red-500"
                                        : "bg-gray-700 border-gray-600 hover:bg-gray-600"
                                }`}
                            >
                                <div className="flex items-center justify-between">
                                    <p className="font-medium text-white">{p.label}</p>
                                    {provider === p.value && <Check className="h-4 w-4 text-red-400" />}
                                </div>
                                <p className="text-sm text-gray-300 mt-1">{p.description}</p>
                            </button>
                        ))
                    )}
                    {saving && (
                        <div className="flex items-center gap-2 text-sm text-gray-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
