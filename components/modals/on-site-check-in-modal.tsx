"use client"

import { useRef, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Camera, Loader2, X } from "lucide-react"
import { REQUIRED_VISIT_PHOTO_KINDS, VISIT_PHOTO_LABELS, ONSITE_UPLOAD_TYPE } from "@/lib/utils/on-site-visit"
import type { OnSitePhotoKind } from "@/lib/models/onSiteRequest.model"

interface Photo {
    kind: OnSitePhotoKind
    url: string
}

interface Props {
    request: any
    onClose: () => void
    onSubmit: () => void
}

/** Phones take 5–10 MB photos; shrink them before uploading. */
async function shrinkImage(file: File): Promise<File> {
    if (!file.type.startsWith("image/") || file.type === "image/heic" || file.type === "image/heif") return file
    try {
        const bitmap = await createImageBitmap(file)
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.round(bitmap.width * scale)
        canvas.height = Math.round(bitmap.height * scale)
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8))
        if (!blob || blob.size >= file.size) return file
        return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" })
    } catch {
        return file
    }
}

/**
 * The engineer has reached the customer: photos of the serial number, the
 * product and the fault are needed before work can start.
 */
export function OnSiteCheckInModal({ request, onClose, onSubmit }: Props) {
    const { toast } = useToast()
    const [photos, setPhotos] = useState<Photo[]>([])
    const [uploading, setUploading] = useState<OnSitePhotoKind | null>(null)
    const [saving, setSaving] = useState(false)
    const [notes, setNotes] = useState("")
    const inputs = useRef<Record<string, HTMLInputElement | null>>({})

    const kinds: OnSitePhotoKind[] = [...REQUIRED_VISIT_PHOTO_KINDS, "other"]
    const missing = REQUIRED_VISIT_PHOTO_KINDS.filter((k) => !photos.some((p) => p.kind === k))

    const upload = async (kind: OnSitePhotoKind, files: FileList | null) => {
        if (!files || files.length === 0) return
        setUploading(kind)
        try {
            for (const original of Array.from(files)) {
                const file = await shrinkImage(original)
                const form = new FormData()
                form.append("file", file)
                form.append("type", ONSITE_UPLOAD_TYPE)
                const res = await fetch("/api/upload", { method: "POST", body: form })
                const data = await res.json().catch(() => ({}))
                if (!res.ok || !data.fileUrl) {
                    toast({ title: "Upload failed", description: data.error || "Could not upload the photo. Check your connection.", variant: "destructive" })
                    break
                }
                setPhotos((prev) => [...prev, { kind, url: data.fileUrl }])
            }
        } finally {
            setUploading(null)
            const input = inputs.current[kind]
            if (input) input.value = ""
        }
    }

    const submit = async () => {
        if (missing.length > 0) return
        setSaving(true)
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/check-in`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ photos, notes }),
            })
            const data = await res.json().catch(() => ({}))
            if (res.ok) {
                toast({ title: "Work started", description: "Photos saved. Good luck with the repair." })
                onSubmit()
            } else {
                toast({ title: "Error", description: data.error || "Could not start work", variant: "destructive" })
            }
        } catch {
            toast({ title: "Error", description: "Network error", variant: "destructive" })
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Start work · {request.ticketId}</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Upload photos of the serial number, the product and the fault before you begin.
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-2">
                    {kinds.map((kind) => {
                        const mine = photos.filter((p) => p.kind === kind)
                        const required = REQUIRED_VISIT_PHOTO_KINDS.includes(kind)
                        return (
                            <div key={kind} className="rounded-lg border border-gray-800 bg-gray-800/40 p-3">
                                <div className="flex items-center justify-between">
                                    <Label className="text-gray-200">
                                        {VISIT_PHOTO_LABELS[kind]}
                                        {required ? <span className="text-red-400"> *</span> : <span className="text-gray-500"> (optional)</span>}
                                    </Label>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={uploading !== null || saving}
                                        className="border-gray-700 bg-transparent text-white hover:bg-gray-800"
                                        onClick={() => inputs.current[kind]?.click()}
                                    >
                                        {uploading === kind ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}
                                        {mine.length ? "Add another" : "Add photo"}
                                    </Button>
                                    <input
                                        ref={(el) => { inputs.current[kind] = el }}
                                        type="file"
                                        accept="image/*"
                                        capture="environment"
                                        multiple={kind === "other"}
                                        className="hidden"
                                        onChange={(e) => upload(kind, e.target.files)}
                                    />
                                </div>
                                {mine.length > 0 && (
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        {mine.map((p) => (
                                            <div key={p.url} className="relative">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={p.url} alt={VISIT_PHOTO_LABELS[kind]} className="h-20 w-20 rounded-md object-cover border border-gray-700" />
                                                <button
                                                    type="button"
                                                    aria-label="Remove photo"
                                                    className="absolute -right-1.5 -top-1.5 rounded-full bg-gray-950 border border-gray-700 p-0.5 text-gray-300 hover:text-white"
                                                    onClick={() => setPhotos((prev) => prev.filter((x) => x.url !== p.url))}
                                                >
                                                    <X className="h-3 w-3" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )
                    })}

                    <div className="grid gap-2">
                        <Label htmlFor="checkin-notes" className="text-gray-300">Notes (optional)</Label>
                        <Textarea id="checkin-notes" className="bg-gray-800 border-gray-700 text-white" placeholder="Anything worth noting on arrival..." value={notes} onChange={(e) => setNotes(e.target.value)} />
                    </div>
                </div>

                <DialogFooter className="flex-col sm:flex-row gap-2">
                    {missing.length > 0 && (
                        <span className="text-xs text-gray-400 sm:mr-auto self-center">
                            Still needed: {missing.map((k) => VISIT_PHOTO_LABELS[k].toLowerCase()).join(", ")}
                        </span>
                    )}
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent hover:bg-gray-800 text-white">
                        Cancel
                    </Button>
                    <Button onClick={submit} disabled={saving || uploading !== null || missing.length > 0} className="bg-cyan-500 hover:bg-cyan-400 text-black font-medium">
                        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Start work
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
