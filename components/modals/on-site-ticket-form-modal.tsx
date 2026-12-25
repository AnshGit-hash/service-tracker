"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useBranchOptions } from "@/components/on-site/use-branch-options"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Combobox } from "@/components/ui/combobox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useAuth } from "@/components/auth-provider"
import { AlertTriangle, CheckCircle2, History, Loader2, Paperclip, X } from "lucide-react"
import { shrinkImage } from "@/lib/utils/shrink-image"
import { ONSITE_UPLOAD_TYPE } from "@/lib/utils/on-site-visit"
import { addMonthsUtc, parseSaleDate } from "@/lib/utils/on-site-warranty"
import { ISSUE_CATEGORIES, PRIORITIES, SERVICE_TYPES, TIME_SLOTS, visitTimeFor } from "@/lib/utils/on-site-ticket"
import { isValidPhone10 } from "@/lib/utils/phone"
import { SerialAnchorDate } from "@/components/serial-anchor/serial-anchor-date"
import { AnchorSummary } from "@/components/serial-anchor/anchor-summary"
import { anchorErrorMessage, anchorIsEnforced, anchorRequiresDate, todayIst, validatePurchaseDate, type SerialAnchorView } from "@/hooks/use-serial-anchor"
import { isFirmAdminRole } from "@/lib/auth/roles"

type Mode = "create" | "edit"

interface Props {
    mode: Mode
    /** The ticket being edited (edit mode). */
    request?: any
    onClose: () => void
    onSubmit: () => void
}

const NONE = "none"

const inputClass = "bg-gray-800 border-gray-700 text-white placeholder:text-gray-500"
const selectContentClass = "bg-gray-800 border-gray-700 text-white"

const dateInputValue = (value?: string | Date | null) => {
    if (!value) return ""
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10)
}

const today = () => todayIst()

/** The catalogue API sends `id`; older responses used `_id`. */
const productKey = (p: any): string => String(p.id ?? p._id ?? p.name)

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
    return (
        <div className="grid gap-4 border-t border-gray-800 pt-4">
            <div>
                <div className="text-sm font-medium text-gray-200">{title}</div>
                {hint && <div className="text-xs text-gray-500 mt-0.5">{hint}</div>}
            </div>
            {children}
        </div>
    )
}

const RECORD_STATUS: Record<string, string> = {
    open: "Open", assigned: "Assigned", engineer_en_route: "Engineer en route", work_in_progress: "In progress", on_hold: "On hold",
    awaiting_part: "Awaiting part", doa: "DOA", closed: "Closed", cancelled: "Cancelled",
}
const day = (v: any) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "")

/** Earlier RMA / on-site jobs for the serial number being typed, and whether it is a replacement unit. */
function SerialHistoryPanel({ history, loading, phoneGiven, onAnchorCorrected }: { history: any | null; loading: boolean; phoneGiven: boolean; onAnchorCorrected?: () => void }) {
    if (!history) return loading ? <div className="flex items-center gap-2 text-xs text-gray-500"><Loader2 className="h-3 w-3 animate-spin" /> Checking this serial number…</div> : null
    const { records = [], replacement, carryOver, anchor } = history
    const anchorBlock = <AnchorSummary anchor={anchor} onCorrected={onAnchorCorrected} />
    if (records.length === 0 && !replacement) return <div className="space-y-2">{anchorBlock}<div className="text-xs text-gray-500">No earlier service record for this serial number.</div></div>
    return (
        <div className="space-y-2">
        {anchorBlock}
        <div className="rounded-md border border-blue-500/30 bg-blue-500/5 p-3 text-sm text-blue-100 space-y-2">
            <div className="flex items-center gap-2 font-medium"><History className="h-4 w-4" /> Seen before: {records.length} earlier record{records.length === 1 ? "" : "s"}</div>
            {replacement && (
                <div className="text-xs text-blue-200">
                    This is a <strong>replacement unit</strong> issued under {replacement.reference} on {day(replacement.issuedAt)} in place of {replacement.replacedSerial}.{" "}
                    {carryOver
                        ? <>It was issued to this customer, so the warranty counts from the original purchase on <strong>{day(carryOver.originalPurchaseDate)}</strong>.</>
                        : phoneGiven
                            ? "It was issued to a different customer, so it starts a new warranty here."
                            : "Enter the customer's phone number to see whether the earlier warranty carries over."}
                </div>
            )}
            {records.length > 0 && (
                <ul className="space-y-1 text-xs">
                    {records.slice(0, 5).map((r: any) => (
                        <li key={`${r.kind}-${r.id}`} className="text-gray-300">
                            <span className="font-mono text-white">{r.reference}</span> · {r.kind === "rma" ? "RMA" : "On-site"} · {day(r.date)} · {RECORD_STATUS[r.status] || String(r.status).replace(/_/g, " ")} · {r.customerName}
                            {r.summary ? <span className="text-gray-400"> — {r.summary}</span> : null}
                        </li>
                    ))}
                    {records.length > 5 && <li className="text-gray-500">…and {records.length - 5} more</li>}
                </ul>
            )}
        </div>
        </div>
    )
}

function Field({ label, required, children, className = "" }: { label: string; required?: boolean; children: React.ReactNode; className?: string }) {
    return (
        <div className={`grid gap-2 ${className}`}>
            <Label className="text-gray-300">{label} {required && <span className="text-red-500">*</span>}</Label>
            {children}
        </div>
    )
}

export function OnSiteTicketFormModal({ mode, request, onClose, onSubmit }: Props) {
    const { toast } = useToast()
    const { user } = useAuth()
    const isOffice = isFirmAdminRole(user?.role) || user?.role === "employee"
    const isCenterManager = user?.role === "branchManager"
    // The firm picks which service center takes the call; a center's own manager always logs it for their center.
    const canAssignNow = isOffice || isCenterManager
    const editing = mode === "edit"

    const [loading, setLoading] = useState(false)
    const [uploading, setUploading] = useState(false)
    const invoiceInput = useRef<HTMLInputElement>(null)

    const [form, setForm] = useState({
        customerName: request?.customerDetails?.name || "",
        customerPhone: request?.customerDetails?.phone || "",
        alternatePhone: request?.customerDetails?.alternatePhone || "",
        customerAddress: request?.customerDetails?.address || "",
        customerPincode: request?.customerDetails?.pincode || "",
        productName: request?.productDetails?.name || "",
        productModel: request?.productDetails?.model || "",
        productSerialNumber: request?.productDetails?.serialNumber || "",
        problemDescription: request?.productDetails?.problemDescription || "",
        serviceType: request?.serviceType || "repair",
        priority: request?.priority || "normal",
        issueCategory: request?.issueCategory || "",
        purchaseDate: dateInputValue(request?.billingDetails?.billingDate),
        billerName: request?.billingDetails?.billerName || "",
        invoiceUrl: request?.billingDetails?.invoiceUrl || "",
        landmark: request?.siteDetails?.landmark || "",
        mapLink: request?.siteDetails?.mapLink || "",
        contactName: request?.siteDetails?.contactName || request?.customerDetails?.name || "",
        contactPhone: request?.siteDetails?.contactPhone || request?.customerDetails?.phone || "",
        timeSlot: request?.siteDetails?.preferredTimeSlot || "anytime",
        engineerId: NONE,
        visitDate: "",
        assignmentNotes: "",
    })
    const [notifyCustomer, setNotifyCustomer] = useState(true)
    const [saveContact, setSaveContact] = useState(false)
    // Purchase-date anchor of the serial being typed (null while unknown or when locking is off).
    const [anchor, setAnchor] = useState<SerialAnchorView | null>(null)
    const [anchorTick, setAnchorTick] = useState(0)

    // The person to ask for on site is the customer unless someone else is entered: it follows the
    // customer's name and phone until the contact fields are edited by hand.
    const [contactTouched, setContactTouched] = useState(() => {
        const name = request?.siteDetails?.contactName || ""
        const phone = request?.siteDetails?.contactPhone || ""
        return !!(name || phone) && (name !== (request?.customerDetails?.name || "") || phone !== (request?.customerDetails?.phone || ""))
    })

    const set = (key: keyof typeof form, value: string) =>
        setForm((f) => {
            const next = { ...f, [key]: value }
            if (!contactTouched && key === "customerName") next.contactName = value
            if (!contactTouched && key === "customerPhone") next.contactPhone = value
            return next
        })
    const [pickedProduct, setPickedProduct] = useState("")
    const onText = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const name = e.target.name
        if (name === "contactName" || name === "contactPhone") setContactTouched(true)
        if (name === "productName" || name === "productModel") setPickedProduct("")
        if (name === "purchaseDate") typedPurchaseDate.current = e.target.value
        set(name as keyof typeof form, e.target.value)
    }
    const sameAsCustomer = () => {
        setContactTouched(false)
        setForm((f) => ({ ...f, contactName: f.customerName, contactPhone: f.customerPhone }))
    }

    // ---- things to pick from (each may be unavailable to this user; the form still works without them)
    const [contacts, setContacts] = useState<any[]>([])
    const [products, setProducts] = useState<any[]>([])
    const [engineers, setEngineers] = useState<any[]>([])
    const [whatsapp, setWhatsapp] = useState<{ enabled: boolean; note: string } | null>(null)

    useEffect(() => {
        let alive = true
        const load = async (url: string, apply: (data: any) => void) => {
            try {
                const res = await fetch(url)
                if (res.ok && alive) apply(await res.json())
            } catch {
                /* optional data */
            }
        }
        load("/api/firm-admin/contacts", (d) => Array.isArray(d) && setContacts(d))
        load("/api/firm-admin/products", (d) => Array.isArray(d) && setProducts(d))
        load("/api/on-site/requests/options", (d) => setWhatsapp({ enabled: !!d.whatsappEnabled, note: d.whatsappNote || "" }))
        return () => {
            alive = false
        }
    }, [editing])

    // ---- service center (firm staff only) and the engineers of the team that takes the call
    const FIRM_TEAM = "__firm__"
    const [branchId, setBranchId] = useState<string>(FIRM_TEAM)
    const branchesOn = useEntitlements().isModuleOn("branches") // the "Handled by" center picker is a Branches feature
    const { branches, suggestions: branchSuggestions } = useBranchOptions(!editing && isOffice, form.customerPincode)
    useEffect(() => {
        if (editing || !canAssignNow) return
        let alive = true
        const team = isOffice ? `?branchId=${encodeURIComponent(branchId === FIRM_TEAM ? "none" : branchId)}` : ""
        setEngineers([])
        fetch(`/api/firm-admin/engineers${team}`)
            .then((r) => (r.ok ? r.json() : []))
            .then((d) => { if (alive && Array.isArray(d)) setEngineers(d.filter((e: any) => e.status === "active")) })
            .catch(() => { /* optional data */ })
        return () => { alive = false }
    }, [editing, canAssignNow, isOffice, branchId])
    useEffect(() => { setForm((f) => (f.engineerId === NONE ? f : { ...f, engineerId: NONE })) }, [branchId])

    // ---- find an existing customer (the same search box as the RMA form: type to search, Enter to enter a new one)
    const customerKey = (c: any): string => String(c.id ?? c._id ?? c.phone)
    const customerOptions = useMemo(
        () => contacts.filter((c) => c.type !== "dealer").map((c) => ({ value: customerKey(c), label: `${c.name} — ${c.phone}` })),
        [contacts]
    )
    const [pickedContact, setPickedContact] = useState("")

    const pickCustomer = (id: string) => {
        const c = contacts.find((x) => customerKey(x) === id)
        if (!c) return // typed text that is not a contact: leave what is already there
        setPickedContact(id)
        setForm((f) => ({
            ...f,
            customerName: c.name || f.customerName,
            customerPhone: c.phone || f.customerPhone,
            customerAddress: c.address || f.customerAddress,
            ...(contactTouched ? {} : { contactName: c.name || f.contactName, contactPhone: c.phone || f.contactPhone }),
        }))
    }

    /** "Priya Nair 9876543210" becomes a name and a phone number, like the RMA form does. */
    const newCustomerFromText = (text: string) => {
        setPickedContact("")
        const parts = text.trim().split(/[-–—\s]+/)
        const hasPhone = parts.length > 1 && /\d/.test(parts[parts.length - 1])
        const name = hasPhone ? parts.slice(0, -1).join(" ") : text.trim()
        setForm((f) => {
            const phone = hasPhone ? parts[parts.length - 1] : f.customerPhone
            return {
                ...f,
                customerName: name,
                customerPhone: phone,
                ...(contactTouched ? {} : { contactName: name, contactPhone: phone }),
            }
        })
    }

    const phoneKnown = useMemo(() => {
        const local = (p: string) => p.replace(/\D/g, "").slice(-10)
        return isValidPhone10(form.customerPhone) && contacts.some((c) => local(c.phone || "") === local(form.customerPhone))
    }, [contacts, form.customerPhone])

    // ---- pick a product from the catalogue (its warranty months come from there, not from this form)
    const productOptions = useMemo(() => products.map((p) => ({ value: productKey(p), label: `${p.name}${p.modelNo ? ` — ${p.modelNo}` : ""}` })), [products])

    const pickProduct = (id: string) => {
        const p = products.find((x) => productKey(x) === id)
        if (!p) return // typed text that is not a product: leave what is already there
        setPickedProduct(id)
        setForm((f) => ({ ...f, productName: p.name || f.productName, productModel: p.modelNo || f.productModel }))
    }

    const productFromText = (text: string) => {
        setPickedProduct("")
        setForm((f) => ({ ...f, productName: text.trim(), productModel: "" }))
    }

    /** The warranty months the product list has for the chosen (or typed) product; the server uses the same rule. */
    const catalogueMonths = useMemo<number | null>(() => {
        const norm = (v: unknown) => String(v ?? "").trim().toLowerCase()
        const hit =
            products.find((p) => productKey(p) === pickedProduct) ??
            products.find((p) => norm(p.name) === norm(form.productName) && norm(p.modelNo) === norm(form.productModel)) ??
            products.find((p) => norm(p.name) === norm(form.productName))
        if (hit && typeof hit.warranty === "number") return hit.warranty
        return typeof request?.suggestedWarrantyMonths === "number" ? request.suggestedWarrantyMonths : null
    }, [products, pickedProduct, form.productName, form.productModel, request?.suggestedWarrantyMonths])

    // ---- warn about an open ticket for the same phone / serial number
    const [duplicates, setDuplicates] = useState<any[]>([])
    useEffect(() => {
        const phone = isValidPhone10(form.customerPhone) ? form.customerPhone : ""
        const serial = form.productSerialNumber.trim().length >= 3 ? form.productSerialNumber.trim() : ""
        if (!phone && !serial) {
            setDuplicates([])
            return
        }
        const timer = setTimeout(async () => {
            try {
                const qs = new URLSearchParams({ phone, serial, ...(request?._id ? { excludeId: request._id } : {}) })
                const res = await fetch(`/api/on-site/requests/duplicates?${qs}`)
                if (res.ok) setDuplicates((await res.json()).duplicates || [])
            } catch {
                setDuplicates([])
            }
        }, 500)
        return () => clearTimeout(timer)
    }, [form.customerPhone, form.productSerialNumber, request?._id])

    // ---- what the system already knows about this serial number (earlier jobs; a replaced unit keeps its original warranty)
    const [serialHistory, setSerialHistory] = useState<any | null>(null)
    const [historyLoading, setHistoryLoading] = useState(false)
    useEffect(() => {
        const serial = form.productSerialNumber.trim()
        const phone = isValidPhone10(form.customerPhone) ? form.customerPhone : ""
        if (serial.length < 3) {
            setSerialHistory(null)
            return
        }
        let alive = true
        const timer = setTimeout(async () => {
            setHistoryLoading(true)
            try {
                const qs = new URLSearchParams({ serial, phone, ...(request?._id ? { excludeId: request._id } : {}) })
                const res = await fetch(`/api/on-site/serial-history?${qs}`)
                if (alive) setSerialHistory(res.ok ? (await res.json()).history || null : null)
            } catch {
                if (alive) setSerialHistory(null)
            } finally {
                if (alive) setHistoryLoading(false)
            }
        }, 500)
        return () => {
            alive = false
            clearTimeout(timer)
        }
    }, [form.productSerialNumber, form.customerPhone, request?._id, anchorTick])

    // ---- wizard steps: the same sections in their current order; Assign & message only exists when creating.
    const [stepIdx, setStepIdx] = useState(0)
    const [stepError, setStepError] = useState<string | null>(null)
    const steps = useMemo(() => {
        const list = ["Customer", "Product & issue", "Purchase & warranty", "Site details"]
        if (!editing) list.push("Assign & message")
        return list
    }, [editing])

    // Each step's required-field check, mirroring handleSubmit's rules exactly.
    const validateStep = (i: number): string | null => {
        if (i === 0) {
            if (!form.customerName.trim() || !form.customerPhone.trim() || !form.customerAddress.trim()) return "Please fill in the customer's name, phone number and address."
            if (!isValidPhone10(form.customerPhone)) return "Please enter a valid 10-digit customer phone number."
            if (form.alternatePhone && !isValidPhone10(form.alternatePhone)) return "Please enter a valid 10-digit alternate phone number."
        }
        if (i === 1) {
            if (!form.productName.trim() || !form.problemDescription.trim()) return "Please fill in the product and the reported issue."
        }
        if (i === 2) {
            if (form.purchaseDate && form.purchaseDate > today()) return "The purchase date can't be in the future."
            // A serial with no saved date must be given one (no "unknown" and no invoice bypass); a locked date is the server's.
            if (anchorRequiresDate(anchor) && form.productSerialNumber.trim()) {
                const dateError = validatePurchaseDate(form.purchaseDate, anchor?.mode)
                if (dateError) return dateError
            }
        }
        if (i === 3) {
            if (form.contactPhone && !isValidPhone10(form.contactPhone)) return "Please enter a valid 10-digit on-site contact number."
            if (form.mapLink && !/^https?:\/\/\S+$/i.test(form.mapLink.trim())) return "The map link must start with http:// or https://."
        }
        return null
    }

    // A replaced unit keeps the warranty of the unit it replaced, so its purchase date is the original one and can't be changed.
    const carryOver = serialHistory?.carryOver ?? null
    const carryOverDate = carryOver ? dateInputValue(carryOver.originalPurchaseDate) : ""
    const typedPurchaseDate = useRef(form.purchaseDate)
    useEffect(() => {
        if (anchor?.mode === "on") return // the purchase-date anchor decides the date (SerialAnchorDate below)
        if (carryOverDate) setForm((f) => (f.purchaseDate === carryOverDate ? f : { ...f, purchaseDate: carryOverDate }))
        else setForm((f) => (f.purchaseDate === typedPurchaseDate.current ? f : { ...f, purchaseDate: typedPurchaseDate.current }))
    }, [carryOverDate, anchor?.mode])

    // ---- invoice photo
    const uploadInvoice = async (files: FileList | null) => {
        const original = files?.[0]
        if (!original) return
        setUploading(true)
        try {
            const file = await shrinkImage(original)
            const body = new FormData()
            body.append("file", file)
            body.append("type", ONSITE_UPLOAD_TYPE)
            const res = await fetch("/api/upload", { method: "POST", body })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || !data.fileUrl) {
                toast({ title: "Upload failed", description: data.error || "Could not upload the invoice. Check your connection.", variant: "destructive" })
                return
            }
            set("invoiceUrl", data.fileUrl)
        } finally {
            setUploading(false)
            if (invoiceInput.current) invoiceInput.current.value = ""
        }
    }

    // ---- what the purchase date and the product's warranty say
    const warrantyHint = useMemo(() => {
        const sale = parseSaleDate(form.purchaseDate)
        if (!sale || catalogueMonths === null) return null
        const expires = addMonthsUtc(sale, catalogueMonths)
        const label = expires.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
        const ended = new Date().toISOString().slice(0, 10) > expires.toISOString().slice(0, 10)
        return { ended, text: `${ended ? `Warranty ended on ${label}` : `Under warranty until ${label}`} (${catalogueMonths} months, from your product list).` }
    }, [form.purchaseDate, catalogueMonths])

    const engineerChosen = form.engineerId !== NONE
    const customerWillBeTold = !editing && notifyCustomer && !!whatsapp?.enabled

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        const fail = (description: string) => toast({ title: "Validation Error", description, variant: "destructive" })

        if (!form.customerName.trim() || !form.customerPhone.trim() || !form.customerAddress.trim()) return fail("Please fill in the customer's name, phone number and address.")
        if (!form.productName.trim() || !form.problemDescription.trim()) return fail("Please fill in the product and the reported issue.")
        if (!isValidPhone10(form.customerPhone)) return fail("Please enter a valid 10-digit customer phone number.")
        if (form.alternatePhone && !isValidPhone10(form.alternatePhone)) return fail("Please enter a valid 10-digit alternate phone number.")
        if (form.contactPhone && !isValidPhone10(form.contactPhone)) return fail("Please enter a valid 10-digit on-site contact number.")
        if (form.mapLink && !/^https?:\/\/\S+$/i.test(form.mapLink.trim())) return fail("The map link must start with http:// or https://.")
        if (form.purchaseDate && form.purchaseDate > today()) return fail("The purchase date can't be in the future.")
        // A serial with no saved date must be given one (no "unknown" and no invoice bypass); a locked date is the server's.
        if (anchorRequiresDate(anchor) && form.productSerialNumber.trim()) {
            const dateError = validatePurchaseDate(form.purchaseDate, anchor?.mode)
            if (dateError) return fail(dateError)
        }

        const payload: any = {
            customerDetails: {
                name: form.customerName.trim(),
                phone: form.customerPhone.trim(),
                alternatePhone: form.alternatePhone.trim(),
                address: form.customerAddress.trim(),
                pincode: form.customerPincode.trim(),
            },
            productDetails: {
                name: form.productName.trim(),
                model: form.productModel.trim(),
                serialNumber: form.productSerialNumber.trim(),
                problemDescription: form.problemDescription.trim(),
            },
            billingDetails: {
                billerName: form.billerName.trim(),
                billingDate: form.purchaseDate || null,
                invoiceUrl: form.invoiceUrl,
            },
            serviceType: form.serviceType,
            priority: form.priority,
            issueCategory: form.issueCategory,
            siteDetails: {
                landmark: form.landmark.trim(),
                mapLink: form.mapLink.trim(),
                contactName: form.contactName.trim(),
                contactPhone: form.contactPhone.trim(),
                preferredTimeSlot: form.timeSlot,
            },
        }
        if (!editing) {
            if (isOffice && branchId !== FIRM_TEAM) payload.branchId = branchId
            payload.notifyCustomer = notifyCustomer
            payload.saveContact = saveContact && !phoneKnown
            if (engineerChosen) {
                payload.assignment = {
                    engineerId: form.engineerId,
                    expectedVisitAt: form.visitDate ? new Date(visitTimeFor(form.visitDate, form.timeSlot as any)).toISOString() : null,
                    notes: form.assignmentNotes.trim(),
                }
            }
        }

        setLoading(true)
        try {
            const res = await fetch(editing ? `/api/on-site/requests/${request._id}` : "/api/on-site/requests", {
                method: editing ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) {
                toast({ title: "Error", description: anchorErrorMessage(data.code, data.error || (editing ? "Failed to update request." : "Failed to create request.")), variant: "destructive" })
                return
            }
            if (editing) {
                toast({ title: "Request Updated", description: "On-site request details have been saved." })
            } else {
                const parts = [`Ticket ${data.ticketId} saved.`]
                if (data.assigned) parts.push("Engineer assigned.")
                if (data.notificationSent) parts.push("Customer notified on WhatsApp.")
                else if (data.notificationReason) parts.push(data.notificationReason)
                toast({ title: "Request Created", description: parts.join(" ") })
                if (data.assignmentError) {
                    toast({ title: "Engineer not assigned", description: `${data.assignmentError} Use Assign from the ticket's details.`, variant: "destructive" })
                }
            }
            onSubmit()
        } catch {
            toast({ title: "Error", description: "Network error", variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    const lastStep = steps.length - 1
    const active = steps[stepIdx]
    const next = () => {
        const error = validateStep(stepIdx)
        if (error) {
            setStepError(error)
            return
        }
        setStepError(null)
        setStepIdx((i) => Math.min(i + 1, lastStep))
    }
    const back = () => {
        setStepError(null)
        setStepIdx((i) => Math.max(i - 1, 0))
    }

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[860px] max-h-[92vh] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">{editing ? "Edit On-Site Request" : "Create On-Site Request"}</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        {editing ? `Update the details of ticket ${request?.ticketId}.` : "Log a field service visit with everything the engineer needs. Only the starred fields are required."}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
                    <div className="flex min-h-[380px]">
                        <nav className="hidden w-44 shrink-0 border-r border-gray-800 pr-3 mr-4 sm:block">
                            <div className="grid content-start gap-1">
                                {steps.map((label, i) => {
                                    const done = i < stepIdx
                                    const isCurrent = i === stepIdx
                                    return (
                                        <div key={label} className={`flex items-start gap-2.5 rounded-md px-2 py-1.5 text-sm ${isCurrent ? "bg-primary/10 text-white" : done ? "text-green-300" : "text-gray-500"}`}>
                                            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${isCurrent ? "border-primary bg-primary text-primary-foreground" : done ? "border-green-500 bg-green-600 text-white" : "border-gray-700 text-gray-500"}`}>
                                                {done ? <CheckCircle2 className="h-3 w-3" /> : i + 1}
                                            </span>
                                            <span className="leading-5">{isCurrent ? label : <button type="button" className="text-left hover:text-gray-300" onClick={() => { setStepError(null); setStepIdx(i) }}>{label}</button>}</span>
                                        </div>
                                    )
                                })}
                            </div>
                            {stepError && <div className="mt-2 px-2 text-xs text-red-400">{stepError}</div>}
                        </nav>

                        <div className="grid flex-1 content-start gap-5 overflow-y-auto">
                    {stepIdx === 0 && duplicates.length > 0 && (
                        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
                            <div className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" /> Already open for this {duplicates.some((d) => d.matchedOn.includes("phone")) ? "customer" : "product"}</div>
                            <ul className="mt-1 space-y-0.5 text-xs">
                                {duplicates.map((d) => (
                                    <li key={d.id}>
                                        <span className="font-mono">{d.ticketId}</span> · {d.customerName}{d.productName ? ` · ${d.productName}` : ""} · {String(d.status).replace(/_/g, " ")}
                                        <span className="text-amber-300/70"> (same {d.matchedOn.join(" and ")})</span>
                                    </li>
                                ))}
                            </ul>
                            <div className="mt-1 text-xs text-amber-300/80">You can still save this ticket if it is a different job.</div>
                        </div>
                    )}

                    {/* ---------------- Customer ---------------- */}
                    {stepIdx === 0 && (
                    <div className="grid gap-4">
                        <div className="text-sm font-medium text-gray-200">Customer</div>
                        {contacts.length > 0 && !editing && (
                            <Combobox
                                value={pickedContact}
                                onChange={pickCustomer}
                                onUnmatchedSubmit={newCustomerFromText}
                                options={customerOptions}
                                placeholder="Search for an existing customer…"
                                emptyText="No customer found. Press Enter to use what you typed as a new customer."
                                inputClassName={inputClass}
                            />
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label="Customer Name" required><Input name="customerName" value={form.customerName} onChange={onText} placeholder="John Doe" className={inputClass} /></Field>
                            <Field label="Phone Number" required><Input name="customerPhone" value={form.customerPhone} onChange={onText} placeholder="9876543210" className={inputClass} /></Field>
                            <Field label="Alternate Phone"><Input name="alternatePhone" value={form.alternatePhone} onChange={onText} placeholder="Optional backup number" className={inputClass} /></Field>
                            <Field label="Pincode"><Input name="customerPincode" value={form.customerPincode} onChange={onText} placeholder="e.g. 226010" className={inputClass} /></Field>
                        </div>
                        <Field label="Site Address" required><Textarea name="customerAddress" value={form.customerAddress} onChange={onText} placeholder="Complete physical address…" className={`${inputClass} min-h-[80px]`} /></Field>
                        {!editing && contacts.length > 0 && isValidPhone10(form.customerPhone) && !phoneKnown && (
                            <label className="flex items-center gap-2 text-sm text-gray-300">
                                <Checkbox checked={saveContact} onCheckedChange={(v) => setSaveContact(v === true)} />
                                Save this customer to Contacts
                            </label>
                        )}
                    </div>
                    )}

                    {/* ---------------- Product & issue ---------------- */}
                    {stepIdx === 1 && (
                    <Section title="Product & issue">
                        {products.length > 0 && (
                            <Field label="Search your products">
                                <Combobox
                                    value={pickedProduct}
                                    onChange={pickProduct}
                                    onUnmatchedSubmit={productFromText}
                                    options={productOptions}
                                    placeholder="Search by product name or model…"
                                    emptyText="No product found. Press Enter to use what you typed."
                                    inputClassName={inputClass}
                                />
                            </Field>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label="Product / System" required><Input name="productName" value={form.productName} onChange={onText} placeholder="e.g. 8-Ch NVR System" className={inputClass} /></Field>
                            <Field label="Model"><Input name="productModel" value={form.productModel} onChange={onText} placeholder="Model number" className={inputClass} /></Field>
                            <Field label="Serial Number" className="md:col-span-2"><Input name="productSerialNumber" value={form.productSerialNumber} onChange={onText} placeholder="Product serial number" className={inputClass} /></Field>
                            {(historyLoading || serialHistory) && (
                                <div className="md:col-span-2">
                                    <SerialHistoryPanel history={serialHistory} loading={historyLoading} phoneGiven={isValidPhone10(form.customerPhone)} onAnchorCorrected={() => setAnchorTick((t) => t + 1)} />
                                </div>
                            )}
                            <Field label="Type of visit">
                                <Select value={form.serviceType} onValueChange={(v) => set("serviceType", v)}>
                                    <SelectTrigger className={inputClass}><SelectValue /></SelectTrigger>
                                    <SelectContent className={selectContentClass}>{SERVICE_TYPES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                                </Select>
                            </Field>
                            <Field label="Issue category">
                                <Select value={form.issueCategory || NONE} onValueChange={(v) => set("issueCategory", v === NONE ? "" : v)}>
                                    <SelectTrigger className={inputClass}><SelectValue /></SelectTrigger>
                                    <SelectContent className={selectContentClass}>
                                        <SelectItem value={NONE}>Not specified</SelectItem>
                                        {ISSUE_CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </Field>
                        </div>
                        <Field label="Priority">
                            <div className="flex gap-2">
                                {PRIORITIES.map((p) => (
                                    <Button
                                        key={p.value}
                                        type="button"
                                        variant="outline"
                                        onClick={() => set("priority", p.value)}
                                        className={`h-9 bg-transparent ${form.priority === p.value ? (p.value === "urgent" ? "border-red-500 text-red-400 bg-red-950/30" : "border-blue-500 text-blue-300 bg-blue-950/30") : "border-gray-700 text-gray-400"}`}
                                    >
                                        {p.label}
                                    </Button>
                                ))}
                            </div>
                        </Field>
                        <Field label="Reported Issue" required><Textarea name="problemDescription" value={form.problemDescription} onChange={onText} placeholder="Describe the problem reported by the customer…" className={`${inputClass} min-h-[90px]`} /></Field>
                    </Section>
                    )}

                    {/* ---------------- Purchase & warranty ---------------- */}
                    {stepIdx === 2 && (
                    <Section title="Purchase & warranty" hint={anchorIsEnforced(anchor) ? "The purchase date of a serial number is saved the first time it is registered and reused on every later visit. The warranty period comes from the product list." : "Optional, but it means the engineer's warranty check starts filled in. The warranty period comes from the product list."}>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <SerialAnchorDate
                                id="onsite-purchase-date"
                                label="Purchase date"
                                labelClassName="text-gray-300"
                                inputClassName={inputClass}
                                serial={form.productSerialNumber}
                                jobKind="on_site"
                                jobId={request?._id}
                                refreshToken={anchorTick}
                                value={form.purchaseDate}
                                max={today()}
                                onChange={(v) => { typedPurchaseDate.current = v; set("purchaseDate", v) }}
                                onAnchor={setAnchor}
                                disabled={!!carryOver && anchor?.mode !== "on"}
                            >
                                {carryOver && anchor?.mode !== "on" && <p className="text-blue-300">Locked: this unit replaced {carryOver.replacedSerialNumber || "an earlier unit"}, so the warranty counts from the original purchase.</p>}
                            </SerialAnchorDate>
                            <Field label="Biller name"><Input name="billerName" value={form.billerName} onChange={onText} placeholder="Shop or billing party" className={inputClass} /></Field>
                            <Field label="Invoice photo">
                                <div className="flex items-center gap-2">
                                    <input ref={invoiceInput} type="file" accept="image/*" className="hidden" onChange={(e) => uploadInvoice(e.target.files)} />
                                    <Button type="button" variant="outline" disabled={uploading} onClick={() => invoiceInput.current?.click()} className="h-9 border-gray-700 bg-transparent text-white hover:bg-gray-800">
                                        {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Paperclip className="mr-2 h-4 w-4" />}
                                        {form.invoiceUrl ? "Replace" : "Attach"}
                                    </Button>
                                    {form.invoiceUrl && (
                                        <>
                                            <a href={form.invoiceUrl} target="_blank" rel="noreferrer" className="text-sm text-blue-400 underline">View invoice</a>
                                            <button type="button" onClick={() => set("invoiceUrl", "")} className="text-gray-500 hover:text-white" aria-label="Remove invoice"><X className="h-4 w-4" /></button>
                                        </>
                                    )}
                                </div>
                            </Field>
                        </div>
                        {warrantyHint && (
                            <div className={`flex items-center gap-2 text-sm ${warrantyHint.ended ? "text-amber-300" : "text-green-400"}`}>
                                <CheckCircle2 className="h-4 w-4" /> {warrantyHint.text} <span className="text-xs text-gray-500">The engineer still checks the product itself.</span>
                            </div>
                        )}
                        {form.purchaseDate && !warrantyHint && form.productName.trim() && (
                            <div className="text-xs text-gray-500">Your product list has no warranty period for this product, so the engineer will enter it.</div>
                        )}
                    </Section>
                    )}

                    {/* ---------------- Site ---------------- */}
                    {stepIdx === 3 && (
                    <Section title="Site details" hint="Helps the engineer find the place and know who to ask for.">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label="Landmark"><Input name="landmark" value={form.landmark} onChange={onText} placeholder="e.g. Opposite the temple, blue gate" className={inputClass} /></Field>
                            <Field label="Map link"><Input name="mapLink" value={form.mapLink} onChange={onText} placeholder="https://maps.google.com/…" className={inputClass} /></Field>
                            <Field label="On-site contact person"><Input name="contactName" value={form.contactName} onChange={onText} placeholder="Who to ask for" className={inputClass} /></Field>
                            <Field label="On-site contact phone"><Input name="contactPhone" value={form.contactPhone} onChange={onText} placeholder="Their phone number" className={inputClass} /></Field>
                            <Field label="Preferred time slot">
                                <Select value={form.timeSlot} onValueChange={(v) => set("timeSlot", v)}>
                                    <SelectTrigger className={inputClass}><SelectValue /></SelectTrigger>
                                    <SelectContent className={selectContentClass}>{TIME_SLOTS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                                </Select>
                            </Field>
                        </div>
                        <div className="flex items-center gap-2 text-xs text-gray-500">
                            <span>The on-site contact is the customer unless you change it: enter someone else if another person will be there.</span>
                            {contactTouched && (
                                <button type="button" onClick={sameAsCustomer} className="text-blue-400 underline whitespace-nowrap">Same as customer</button>
                            )}
                        </div>
                    </Section>
                    )}

                    {/* ---------------- Assign now ---------------- */}
                    {stepIdx === lastStep && !editing && canAssignNow && (
                        <Section title={isOffice ? "Service center & assignment" : "Assign now"} hint="Optional. Leave it as “Assign later” to pick an engineer from the ticket afterwards.">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {isOffice && branchesOn && (
                                    <Field label="Handled by" className="md:col-span-2">
                                        <Select value={branchId} onValueChange={setBranchId}>
                                            <SelectTrigger className={inputClass}><SelectValue /></SelectTrigger>
                                            <SelectContent className={`${selectContentClass} max-h-64`}>
                                                <SelectItem value={FIRM_TEAM}>Firm&apos;s own engineers</SelectItem>
                                                {branches.map((b) => (
                                                    <SelectItem key={b.id} value={b.id}>
                                                        {b.name}{b.city ? ` — ${b.city}` : ""}{branchSuggestions[b.id] ? "  ★" : ""}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        {branches.some((b) => branchSuggestions[b.id]) && (
                                            <span className="text-xs text-blue-300">
                                                ★ {branches.filter((b) => branchSuggestions[b.id]).map((b) => `${b.name} (${branchSuggestions[b.id]})`).join("; ")}
                                            </span>
                                        )}
                                    </Field>
                                )}
                                <Field label="Engineer">
                                    <Select value={form.engineerId} onValueChange={(v) => set("engineerId", v)}>
                                        <SelectTrigger className={inputClass}><SelectValue /></SelectTrigger>
                                        <SelectContent className={`${selectContentClass} max-h-64`}>
                                            <SelectItem value={NONE}>Assign later</SelectItem>
                                            {engineers.map((en) => <SelectItem key={en._id || en.id} value={en._id || en.id}>{en.name}{en.area ? ` — ${en.area}` : ""}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                </Field>
                                {engineerChosen && (
                                    <Field label="Visit date"><Input name="visitDate" type="date" min={today()} value={form.visitDate} onChange={onText} className={inputClass} /></Field>
                                )}
                                {engineerChosen && (
                                    <Field label="Note for the engineer" className="md:col-span-2"><Input name="assignmentNotes" value={form.assignmentNotes} onChange={onText} placeholder="Optional" className={inputClass} /></Field>
                                )}
                            </div>
                            {engineerChosen && form.visitDate && <div className="text-xs text-gray-500">Visit time follows the preferred time slot above ({TIME_SLOTS.find((s) => s.value === form.timeSlot)?.label}).</div>}
                        </Section>
                    )}

                    {/* ---------------- Customer message ---------------- */}
                    {stepIdx === lastStep && !editing && (
                        <Section title="Message to the customer">
                            <label className={`flex items-start gap-2 text-sm ${whatsapp && !whatsapp.enabled ? "text-gray-500" : "text-gray-300"}`}>
                                <Checkbox className="mt-0.5" checked={notifyCustomer && !!whatsapp?.enabled} disabled={!whatsapp?.enabled} onCheckedChange={(v) => setNotifyCustomer(v === true)} />
                                <span>
                                    Send a WhatsApp confirmation
                                    {whatsapp?.enabled ? (
                                        <span className="block text-xs text-gray-500">
                                            {customerWillBeTold
                                                ? `${form.customerName || "The customer"} will get their ticket number on ${form.customerPhone || "their number"}${engineerChosen ? ", then who is coming and their number" : ""}.`
                                                : "The customer won't be messaged."}
                                        </span>
                                    ) : (
                                        <span className="block text-xs text-gray-500">{whatsapp ? `${whatsapp.note || "WhatsApp is off for this firm."} The customer won't be messaged.` : "Checking…"}</span>
                                    )}
                                </span>
                            </label>
                        </Section>
                    )}
                        </div>
                    </div>

                    <DialogFooter className="mt-2 sm:justify-between">
                        <div className="text-xs text-gray-500 self-center">Step {stepIdx + 1} of {steps.length} — {active}</div>
                        <div className="flex gap-2">
                            <Button type="button" variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                            {stepIdx > 0 && (
                                <Button type="button" variant="outline" onClick={back} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Back</Button>
                            )}
                            {stepIdx < lastStep ? (
                                <Button type="button" onClick={next} className="bg-primary hover:bg-primary/90 text-primary-foreground">Next</Button>
                            ) : (
                                <Button type="submit" disabled={loading || uploading} className="bg-primary hover:bg-primary/90 text-primary-foreground">
                                    {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    {editing ? "Save Changes" : "Create Request"}
                                </Button>
                            )}
                        </div>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
