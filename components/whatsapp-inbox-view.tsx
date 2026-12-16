"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle, ArrowLeft, Building2, Check, CheckCheck, Clock, FileText, Loader2, Lock, MessageSquarePlus,
  Paperclip, RefreshCw, Search, Send, User, UserCog, Users, Wrench, X, Zap,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { missingFields, previewTemplate, templateFields, type TemplateDefLike } from "@/lib/whatsapp-template-fields"

// --- Types (mirror lib/services/whatsappInbox.service.ts) ---
type Kind = "firm" | "customer" | "staff" | "service_center" | "unknown"
interface Match { kind: Kind; name: string | null; detail: string | null }
interface Conversation {
  waId: string
  profileName: string | null
  match: Match
  lastMessageAt: string | null
  lastMessagePreview: string
  lastDirection: "in" | "out" | null
  unreadCount: number
  lastInboundAt: string | null
  sessionOpen: boolean
}
interface Message {
  _id: string
  waId: string
  direction: "in" | "out"
  type: string
  body: string
  wamid: string | null
  status: "pending" | "sent" | "delivered" | "read" | "failed" | "received"
  source: "system" | "inbox" | "webhook" | "external"
  templateName?: string | null
  templateHeader?: string | null
  templateFooter?: string | null
  templateButtons?: string[]
  attachment?: { kind: string; filename?: string | null; link?: string | null; mediaId?: string | null } | null
  reaction?: string | null
  error?: string | null
  sentBy?: { id: string; name: string } | null
  redacted?: boolean
  createdAt: string
}
interface WebhookHealth {
  configured: boolean
  lastOkAt: string | null
  lastRejectedAt: string | null
  lastRejectedReason: string | null
  rejectingNow: boolean
  diagnosis: string | null
  ignoredUnknownCount: number
  recentRejected: { at: string; reason: string; ip: string; userAgent: string; looksLikeMeta: boolean }[]
  stuckOutgoing: number
  hidden: boolean
}
interface TemplateDef extends TemplateDefLike { id?: string; status: string; category: string }
interface DirectoryEntry { waId: string; name: string; phone: string; kind: Kind; detail: string }

const FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "firm", label: "Firms" },
  { key: "customer", label: "Customers" },
  { key: "service_center", label: "Service centers" },
  { key: "staff", label: "Staff" },
  { key: "unknown", label: "Unknown" },
]

const KIND_STYLE: Record<Kind, { label: string; badge: string; avatar: string; Icon: typeof User }> = {
  firm: { label: "Firm", badge: "bg-blue-500/15 text-blue-300 border-blue-500/30", avatar: "bg-blue-600/80", Icon: Building2 },
  customer: { label: "Customer", badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30", avatar: "bg-emerald-600/80", Icon: Users },
  service_center: { label: "Service center", badge: "bg-amber-500/15 text-amber-300 border-amber-500/30", avatar: "bg-amber-600/80", Icon: Wrench },
  staff: { label: "Staff", badge: "bg-purple-500/15 text-purple-300 border-purple-500/30", avatar: "bg-purple-600/80", Icon: UserCog },
  unknown: { label: "Unknown", badge: "bg-gray-500/15 text-gray-300 border-gray-500/30", avatar: "bg-gray-600", Icon: User },
}

function formatPhone(waId: string) {
  if (waId.length === 12 && waId.startsWith("91")) return `+91 ${waId.slice(2, 7)} ${waId.slice(7)}`
  return `+${waId}`
}
function displayName(c: Pick<Conversation, "match" | "profileName" | "waId">) {
  return c.match?.name || c.profileName || formatPhone(c.waId)
}
function initials(name: string) {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, "").trim().split(/\s+/)
  return ((parts[0]?.[0] ?? "#") + (parts[1]?.[0] ?? "")).toUpperCase()
}
function RejectedCallsList({ calls }: { calls: WebhookHealth["recentRejected"] }) {
  if (!calls?.length) return null
  return (
    <details className="mt-1">
      <summary className="cursor-pointer select-none opacity-80">Recent rejected calls ({calls.length})</summary>
      <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
        {calls.map((c, i) => (
          <li key={i} className="break-all rounded bg-black/20 px-2 py-1">
            {new Date(c.at).toLocaleString()} · {c.ip} · {c.userAgent || "no user-agent"} · {c.reason} · {c.looksLikeMeta ? "looks like Meta" : "not Meta"}
          </li>
        ))}
      </ul>
    </details>
  )
}
function listTime(iso: string | null) {
  if (!iso) return ""
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return "Yesterday"
  return d.toLocaleDateString([], { day: "2-digit", month: "short" })
}
function dayLabel(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return "Today"
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return "Yesterday"
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" })
}
function windowLeft(lastInboundAt: string | null) {
  if (!lastInboundAt) return null
  const ms = new Date(lastInboundAt).getTime() + 24 * 3600 * 1000 - Date.now()
  if (ms <= 0) return null
  const h = Math.floor(ms / 3600000)
  return h >= 1 ? `${h}h left` : `${Math.max(1, Math.floor(ms / 60000))}m left`
}

function useVisibleInterval(fn: () => void, ms: number, deps: unknown[]) {
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === "visible") fn() }, ms)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

function Avatar({ name, kind, size = "md" }: { name: string; kind: Kind; size?: "md" | "lg" }) {
  const s = KIND_STYLE[kind] ?? KIND_STYLE.unknown
  const dim = size === "lg" ? "h-11 w-11 text-sm" : "h-10 w-10 text-xs"
  return <div className={`${dim} ${s.avatar} shrink-0 rounded-full flex items-center justify-center font-semibold text-white`}>{initials(name)}</div>
}

function KindBadge({ kind }: { kind: Kind }) {
  const s = KIND_STYLE[kind] ?? KIND_STYLE.unknown
  return <span title={s.label} className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${s.badge}`}><s.Icon className="h-3 w-3 shrink-0" /><span className="sr-only sm:not-sr-only">{s.label}</span></span>
}

function StatusTick({ m }: { m: Message }) {
  if (m.direction !== "out") return null
  if (m.status === "failed") return <span title={m.error ?? "Failed"}><AlertTriangle className="h-3.5 w-3.5 text-red-400" /></span>
  if (m.status === "read") return <span title="Read"><CheckCheck className="h-4 w-4 text-[#53bdeb]" /></span>
  if (m.status === "delivered") return <span title="Delivered"><CheckCheck className="h-4 w-4 text-gray-400" /></span>
  if (m.status === "sent") return <span title="Sent"><Check className="h-4 w-4 text-gray-400" /></span>
  return <Clock className="h-3.5 w-3.5 text-gray-500" />
}

/**
 * Media from outside is never opened as a page (that would run it on our origin). Images, audio and video render inline through
 * their own tags; everything else is offered as a download. No iframe or object, ever.
 */
export type AttachmentView = "image" | "audio" | "video" | "download"
export function attachmentView(kind: string, href: string | null): AttachmentView | null {
  if (!href) return null
  return kind === "image" || kind === "sticker" ? "image" : kind === "audio" ? "audio" : kind === "video" ? "video" : "download"
}

export function Attachment({ att, href, out }: { att: NonNullable<Message["attachment"]>; href: string | null; out: boolean }) {
  const [failed, setFailed] = useState(false)
  const view = failed ? "download" : attachmentView(att.kind, href)
  const label = att.filename || att.kind
  const box = `mb-1.5 rounded-lg px-2.5 py-2 text-xs ${out ? "bg-black/20" : "bg-gray-900/60"}`
  const onError = () => setFailed(true)

  // Files we sent sit on the storage domain, where browsers ignore `download`: a new tab keeps the inbox open.
  // What a customer sent comes through our own origin and is only ever downloaded.
  const linkStyle = "ml-auto shrink-0 text-sky-400 hover:underline"
  const link = !href ? null : out && att.link
    ? <a href={href} target="_blank" rel="noopener noreferrer" className={linkStyle}>Open</a>
    : <a href={href} download={att.filename || true} rel="noopener noreferrer" className={linkStyle}>Download</a>

  if (href && view === "image") {
    const sticker = att.kind === "sticker"
    // Fixed height: the chat scrolls to the newest message before images have loaded, so they must not grow afterwards.
    return (
      <div className={box}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={href} alt={label} loading="lazy" onError={onError} className={`${sticker ? "h-32" : "h-64"} w-auto max-w-full rounded object-contain`} />
        {!sticker && <div className="mt-1 flex">{link}</div>}
      </div>
    )
  }
  if (href && (view === "audio" || view === "video")) {
    return (
      <div className={box}>
        {view === "audio"
          ? <audio controls preload="none" src={href} onError={onError} className="w-72 max-w-full" aria-label={label} />
          : <video controls preload="none" src={href} onError={onError} className="max-h-64 max-w-full rounded" aria-label={label} />}
        <div className="mt-1 flex">{link}</div>
      </div>
    )
  }
  return (
    <div className={box}>
      <div className="flex items-center gap-2">
        {att.kind === "document" ? <FileText className="h-4 w-4 shrink-0 text-gray-300" /> : <Paperclip className="h-4 w-4 shrink-0 text-gray-300" />}
        <span title={label} className="line-clamp-3 min-w-0 break-words text-gray-200">{label}</span>
        {link}
      </div>
      {failed && <p className="mt-1 text-gray-400">This can&apos;t be shown here.{out ? "" : " Try downloading it. If that fails too, WhatsApp no longer has the file."}</p>}
    </div>
  )
}

function MessageBubble({ m }: { m: Message }) {
  const out = m.direction === "out"
  const isTemplate = m.type === "template"
  const external = m.source === "external"
  const att = m.attachment
  const time = new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  const attachmentHref = att?.link || (att?.mediaId && !out ? `/api/master-admin/whatsapp/media/${att.mediaId}` : null)

  return (
    <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
      <div className={`relative max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 shadow-sm ${
        out ? (external ? "bg-gray-700/60 border border-dashed border-gray-600 rounded-br-md" : "bg-red-950/70 border border-red-900/60 rounded-br-md")
            : "bg-gray-800 border border-gray-700 rounded-bl-md"
      }`}>
        {out && (isTemplate || m.source === "system" || m.sentBy) && (
          <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] uppercase tracking-wide text-red-300/80">
            {isTemplate && <span className="inline-flex min-w-0 items-center gap-1"><FileText className="h-3 w-3 shrink-0" /><span className="min-w-0 break-words">{m.templateName}</span></span>}
            {m.source === "system" && <span className="inline-flex items-center gap-1 text-gray-400"><Zap className="h-3 w-3" />Automatic</span>}
            {m.sentBy && <span className="normal-case tracking-normal text-gray-400">by {m.sentBy.name}</span>}
          </div>
        )}

        {att && <Attachment att={att} href={attachmentHref} out={out} />}

        {m.templateHeader && <div className="mb-1 break-words text-sm font-semibold text-white">{m.templateHeader}</div>}
        <div className={`whitespace-pre-wrap break-words text-sm ${external ? "italic text-gray-400" : "text-gray-100"}`}>{m.body}</div>
        {m.templateFooter && <div className="mt-1 text-xs text-gray-400">{m.templateFooter}</div>}
        {m.redacted && <div className="mt-1 inline-flex items-center gap-1 text-[10px] text-gray-500"><Lock className="h-3 w-3" />Code hidden for security</div>}

        {!!m.templateButtons?.length && (
          <div className="mt-2 grid gap-1 border-t border-white/10 pt-2">
            {m.templateButtons.map((b, i) => <div key={i} className="text-center text-xs font-medium text-sky-400">{b}</div>)}
          </div>
        )}

        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-gray-400">
          <span>{time}</span>
          <StatusTick m={m} />
        </div>
        {m.status === "failed" && m.error && <div className="mt-1 break-words text-[11px] text-red-300">{m.error}</div>}
        {m.reaction && <span className={`absolute -bottom-3 ${out ? "left-2" : "right-2"} rounded-full border border-gray-700 bg-gray-900 px-1.5 text-sm`}>{m.reaction}</span>}
      </div>
    </div>
  )
}

// --- Template send dialog (also used to start a new conversation) ---
function TemplateDialog({
  open, onOpenChange, recipient, onSent,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  recipient: { waId: string; name: string } | null
  onSent: (waId: string) => void
}) {
  const { toast } = useToast()
  const [templates, setTemplates] = useState<TemplateDef[]>([])
  const [configured, setConfigured] = useState(true)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<TemplateDef | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [to, setTo] = useState<{ waId: string; name: string } | null>(recipient)
  const [dirQuery, setDirQuery] = useState("")
  const [dirResults, setDirResults] = useState<DirectoryEntry[]>([])

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/master-admin/whatsapp/templates${refresh ? "?refresh=1" : ""}`)
      const data = await res.json()
      if (res.ok) { setTemplates(data.templates ?? []); setConfigured(data.configured !== false) }
    } finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (!open) return
    setTo(recipient); setSelected(null); setValues({}); setQuery(""); setDirQuery(""); setDirResults([])
    if (!templates.length) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recipient])

  useEffect(() => {
    if (to || dirQuery.trim().length < 2) { setDirResults([]); return }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/master-admin/whatsapp/directory?q=${encodeURIComponent(dirQuery)}`)
      if (res.ok) setDirResults(await res.json())
    }, 250)
    return () => clearTimeout(t)
  }, [dirQuery, to])

  const approved = useMemo(() => templates
    .filter((t) => t.status === "APPROVED")
    .filter((t) => !query.trim() || t.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [templates, query])

  const fields = selected ? templateFields(selected) : []
  const preview = selected ? previewTemplate(selected, values) : null
  const rawDigits = dirQuery.replace(/\D/g, "")
  const canUseRaw = !to && rawDigits.length >= 10 && rawDigits.length <= 15

  const send = async () => {
    if (!selected || !to) return
    const missing = missingFields(selected, values)
    if (missing.length) { toast({ title: "Fill in all fields", description: missing.map((f) => f.label).join(", "), variant: "destructive" }); return }
    setSending(true)
    try {
      const res = await fetch("/api/master-admin/whatsapp/send-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.waId, templateName: selected.name, language: selected.language, values }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Send failed")
      toast({ title: "Template sent", description: `${selected.name} → ${to.name}` })
      onOpenChange(false)
      onSent(data.waId ?? to.waId)
    } catch (e: any) {
      toast({ title: "Could not send", description: e.message, variant: "destructive" })
    } finally { setSending(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl bg-gray-900 border-gray-700 text-white p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-6">
          <DialogTitle className="text-white">Send WhatsApp template</DialogTitle>
          <DialogDescription className="text-gray-400">Templates can be sent any time. Only Meta-approved templates are listed.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px] gap-0 border-t border-gray-800 max-h-[70vh]">
          <div className="p-6 space-y-5 overflow-y-auto">
            {/* Recipient */}
            <div className="space-y-2">
              <label className="text-xs font-medium uppercase tracking-wide text-gray-400">To</label>
              {to ? (
                <div className="flex items-center gap-3 rounded-lg border border-gray-700 bg-gray-800 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{to.name}</div>
                    <div className="text-xs text-gray-400">{formatPhone(to.waId)}</div>
                  </div>
                  {!recipient && <button onClick={() => setTo(null)} className="ml-auto text-gray-400 hover:text-white"><X className="h-4 w-4" /></button>}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                    <Input autoFocus value={dirQuery} onChange={(e) => setDirQuery(e.target.value)} placeholder="Search a firm or customer, or type a phone number" className="pl-9 bg-gray-800 border-gray-700 text-white" />
                  </div>
                  <div className="rounded-lg border border-gray-800 divide-y divide-gray-800 max-h-48 overflow-y-auto empty:hidden">
                    {canUseRaw && (
                      <button onClick={() => setTo({ waId: rawDigits.length === 10 ? "91" + rawDigits : rawDigits, name: formatPhone(rawDigits.length === 10 ? "91" + rawDigits : rawDigits) })} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-800">
                        <MessageSquarePlus className="h-4 w-4 text-red-400" /><span className="text-sm">Send to {formatPhone(rawDigits.length === 10 ? "91" + rawDigits : rawDigits)}</span>
                      </button>
                    )}
                    {dirResults.map((d) => (
                      <button key={d.waId} onClick={() => setTo({ waId: d.waId, name: d.name })} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-800">
                        <Avatar name={d.name} kind={d.kind} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm">{d.name}</div>
                          <div className="truncate text-xs text-gray-400">{d.detail} · {d.phone}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Template picker */}
            {!selected ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium uppercase tracking-wide text-gray-400">Template</label>
                  <button onClick={() => load(true)} className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-white"><RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />Refresh</button>
                </div>
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search templates" className="bg-gray-800 border-gray-700 text-white" />
                <div className="rounded-lg border border-gray-800 divide-y divide-gray-800 max-h-72 overflow-y-auto">
                  {!configured && <div className="p-4 text-sm text-amber-300">Set WHATSAPP_BUSINESS_ACCOUNT_ID on the server to load templates.</div>}
                  {configured && loading && !templates.length && <div className="flex items-center gap-2 p-4 text-sm text-gray-400"><Loader2 className="h-4 w-4 animate-spin" />Loading templates…</div>}
                  {configured && !loading && !approved.length && <div className="p-4 text-sm text-gray-400">No approved templates found.</div>}
                  {approved.map((t) => {
                    const body = t.components.find((c: any) => String(c.type).toUpperCase() === "BODY")?.text ?? ""
                    return (
                      <button key={`${t.name}-${t.language}`} onClick={() => { setSelected(t); setValues({}) }} className="block w-full px-3 py-2.5 text-left hover:bg-gray-800">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="min-w-0 break-words text-sm font-medium">{t.name}</span>
                          <span className="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-400">{t.language}</span>
                          <span className="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-400">{t.category?.toLowerCase()}</span>
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-xs text-gray-400">{body}</div>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <button onClick={() => setSelected(null)} className="shrink-0 text-gray-400 hover:text-white"><ArrowLeft className="h-4 w-4" /></button>
                  <span className="min-w-0 break-words text-sm font-medium">{selected.name}</span>
                  <span className="rounded bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-400">{selected.language}</span>
                </div>
                {!fields.length && <p className="text-sm text-gray-400">This template has no variables.</p>}
                {fields.map((f) => (
                  <div key={f.key} className="space-y-1">
                    <label className="text-xs text-gray-400">{f.label}</label>
                    <Input
                      value={values[f.key] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                      placeholder={f.example ? `e.g. ${f.example}` : f.kind === "media" ? "https://…" : ""}
                      className="bg-gray-800 border-gray-700 text-white"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live preview */}
          <div className="hidden md:flex flex-col border-l border-gray-800 bg-[#0b141a] p-5">
            <div className="mb-3 text-xs font-medium uppercase tracking-wide text-gray-500">Preview</div>
            {preview ? (
              <div className="ml-auto w-full rounded-2xl rounded-br-md border border-red-900/60 bg-red-950/70 px-3.5 py-2.5">
                {preview.headerMedia && <div className="mb-2 flex items-center gap-2 rounded-lg bg-black/20 px-2.5 py-2 text-xs text-gray-300"><FileText className="h-4 w-4" />{preview.headerMedia}</div>}
                {preview.header && <div className="mb-1 text-sm font-semibold">{preview.header}</div>}
                <div className="whitespace-pre-wrap break-words text-sm text-gray-100">{preview.body}</div>
                {preview.footer && <div className="mt-1 text-xs text-gray-400">{preview.footer}</div>}
                {!!preview.buttons.length && <div className="mt-2 grid gap-1 border-t border-white/10 pt-2">{preview.buttons.map((b, i) => <div key={i} className="text-center text-xs font-medium text-sky-400">{b}</div>)}</div>}
              </div>
            ) : <div className="text-sm text-gray-600">Pick a template to preview it.</div>}
            <div className="flex-1" />
            <Button onClick={send} disabled={!selected || !to || sending} className="mt-4 w-full bg-red-600 hover:bg-red-700">
              {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}Send template
            </Button>
          </div>
        </div>
        <div className="md:hidden border-t border-gray-800 p-4">
          <Button onClick={send} disabled={!selected || !to || sending} className="w-full bg-red-600 hover:bg-red-700">
            {sending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}Send template
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// --- Main inbox ---
export function WhatsAppInboxView() {
  const { toast } = useToast()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [totals, setTotals] = useState({ conversations: 0, unread: 0 })
  const [webhook, setWebhook] = useState<WebhookHealth | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [filter, setFilter] = useState("all")
  const [search, setSearch] = useState("")
  const [activeId, setActiveId] = useState<string | null>(null)
  const [active, setActive] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  const [templateRecipient, setTemplateRecipient] = useState<{ waId: string; name: string } | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const lastCountRef = useRef(0)

  const loadList = useCallback(async (quiet = false) => {
    if (!quiet) setListLoading(true)
    try {
      const sp = new URLSearchParams()
      if (search.trim()) sp.set("search", search.trim())
      if (filter === "unread") sp.set("unread", "1")
      else if (filter !== "all") sp.set("kind", filter)
      const res = await fetch(`/api/master-admin/whatsapp/conversations?${sp}`)
      if (res.ok) {
        const data = await res.json()
        setConversations(data.conversations)
        setTotals(data.totals)
        setWebhook(data.webhook ?? null)
      }
    } catch (e) { console.error(e) } finally { setListLoading(false) }
  }, [filter, search])

  const loadChat = useCallback(async (waId: string, quiet = false) => {
    if (!quiet) setChatLoading(true)
    try {
      const res = await fetch(`/api/master-admin/whatsapp/conversations/${waId}`)
      if (res.ok) {
        const data = await res.json()
        setActive(data.contact)
        setMessages(data.messages)
        if (data.contact.unreadCount > 0) {
          fetch(`/api/master-admin/whatsapp/conversations/${waId}`, { method: "POST" }).then(() => {
            setConversations((cs) => cs.map((c) => (c.waId === waId ? { ...c, unreadCount: 0 } : c)))
          })
        }
      }
    } catch (e) { console.error(e) } finally { setChatLoading(false) }
  }, [])

  useEffect(() => { const t = setTimeout(() => loadList(), search ? 250 : 0); return () => clearTimeout(t) }, [loadList, search])
  useEffect(() => { if (activeId) { lastCountRef.current = 0; loadChat(activeId) } else { setActive(null); setMessages([]) } }, [activeId, loadChat])
  useVisibleInterval(() => loadList(true), 15000, [loadList])
  useVisibleInterval(() => { if (activeId) loadChat(activeId, true) }, 6000, [activeId, loadChat])

  useEffect(() => {
    if (messages.length !== lastCountRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: lastCountRef.current ? "smooth" : "auto" })
      lastCountRef.current = messages.length
    }
  }, [messages])

  const sendText = async () => {
    if (!active || !draft.trim()) return
    setSending(true)
    try {
      const res = await fetch("/api/master-admin/whatsapp/send-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: active.waId, text: draft }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Send failed")
      setDraft("")
      await Promise.all([loadChat(active.waId, true), loadList(true)])
    } catch (e: any) {
      toast({ title: "Could not send", description: e.message, variant: "destructive" })
      loadChat(active.waId, true)
    } finally { setSending(false) }
  }

  const dismissWebhook = async () => {
    setWebhook((w) => (w ? { ...w, hidden: true } : w))
    try { await fetch("/api/master-admin/whatsapp/webhook-health", { method: "POST" }) } catch (e) { console.error(e) }
    loadList(true)
  }

  const openTemplate = (recipient: { waId: string; name: string } | null) => { setTemplateRecipient(recipient); setTemplateOpen(true) }

  const grouped = useMemo(() => {
    const out: { day: string; items: Message[] }[] = []
    for (const m of messages) {
      const day = dayLabel(m.createdAt)
      if (!out.length || out[out.length - 1].day !== day) out.push({ day, items: [] })
      out[out.length - 1].items.push(m)
    }
    return out
  }, [messages])

  const activeName = active ? displayName(active) : ""
  const left = active ? windowLeft(active.lastInboundAt) : null

  return (
    <div className="overflow-hidden rounded-xl border border-gray-700 bg-gray-800">
      {/* minmax(0,1fr), not 1fr: a long file name, link or contact name must not widen the chat and push Send off screen. */}
      <div className="grid h-[calc(100vh-220px)] min-h-[560px] grid-cols-1 md:grid-cols-[360px_minmax(0,1fr)]">
        {/* Conversation list */}
        <aside className={`flex min-h-0 flex-col border-gray-700 md:border-r ${activeId ? "hidden md:flex" : "flex"}`}>
          <div className="space-y-3 border-b border-gray-700 p-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-white">WhatsApp</h2>
                <p className="text-xs text-gray-400">{totals.conversations} conversations · {totals.unread} unread</p>
              </div>
              <div className="flex gap-1.5">
                <Button size="icon" variant="ghost" onClick={() => loadList()} className="h-8 w-8 text-gray-300 hover:bg-gray-700 hover:text-white" title="Refresh">
                  <RefreshCw className={`h-4 w-4 ${listLoading ? "animate-spin" : ""}`} />
                </Button>
                <Button size="sm" onClick={() => openTemplate(null)} className="h-8 bg-red-600 hover:bg-red-700">
                  <MessageSquarePlus className="h-4 w-4 mr-1.5" />New
                </Button>
              </div>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, firm or number" className="h-9 pl-9 bg-gray-900 border-gray-700 text-white" />
            </div>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
              {FILTERS.map((f) => (
                <button key={f.key} onClick={() => setFilter(f.key)} className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors ${filter === f.key ? "bg-red-600 text-white" : "bg-gray-900 text-gray-300 hover:bg-gray-700"}`}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {webhook && !webhook.hidden && (webhook.rejectingNow || !webhook.lastOkAt || webhook.stuckOutgoing > 0) && (
            <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[11px] leading-relaxed text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {webhook.rejectingNow ? "Meta's webhook calls are being rejected" : !webhook.lastOkAt ? "No webhook events received from Meta yet" : "Delivery updates are missing"}
                <button onClick={dismissWebhook} title="Dismiss" className="ml-auto rounded p-0.5 text-amber-200/70 hover:bg-amber-500/20 hover:text-amber-100"><X className="h-3.5 w-3.5" /></button>
              </div>
              <div className="mt-0.5 text-amber-200/80">
                {webhook.rejectingNow
                  ? `Last genuine Meta call: ${webhook.lastOkAt ? listTime(webhook.lastOkAt) : "never"}. Last rejection: ${webhook.lastRejectedReason} (${listTime(webhook.lastRejectedAt)}). ${webhook.diagnosis ?? ""} Incoming messages and ticks won't show until this is fixed.`
                  : !webhook.lastOkAt
                    ? "Incoming messages, ticks and the reply window all come from Meta's webhook. Point it at /api/whatsapp/webhook in the Meta App Dashboard."
                    : `${webhook.stuckOutgoing} sent message(s) never got a delivered/read update. Last webhook event ${listTime(webhook.lastOkAt)}.`}
              </div>
              <RejectedCallsList calls={webhook.recentRejected} />
            </div>
          )}
          {webhook && !webhook.rejectingNow && webhook.ignoredUnknownCount > 0 && (
            <div className="border-b border-gray-800 px-4 py-1.5 text-[10px] text-gray-500">
              {webhook.ignoredUnknownCount} unsigned call(s) from unknown sources ignored — not from Meta.
              <RejectedCallsList calls={webhook.recentRejected} />
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {listLoading && !conversations.length && <div className="flex items-center justify-center gap-2 p-8 text-sm text-gray-400"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>}
            {!listLoading && !conversations.length && (
              <div className="p-8 text-center text-sm text-gray-400">
                {search || filter !== "all" ? "No conversations match." : "No WhatsApp messages yet. Messages sent by SmartCare and replies from customers will appear here."}
              </div>
            )}
            {conversations.map((c) => {
              const name = displayName(c)
              const selected = c.waId === activeId
              return (
                <button key={c.waId} onClick={() => setActiveId(c.waId)} className={`flex w-full gap-3 border-b border-gray-700/60 px-4 py-3 text-left transition-colors ${selected ? "bg-gray-700/70" : "hover:bg-gray-700/40"}`}>
                  <Avatar name={name} kind={c.match?.kind ?? "unknown"} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className={`truncate text-sm ${c.unreadCount ? "font-semibold text-white" : "font-medium text-gray-100"}`}>{name}</span>
                      <span className={`ml-auto shrink-0 text-[11px] ${c.unreadCount ? "text-red-400" : "text-gray-500"}`}>{listTime(c.lastMessageAt)}</span>
                    </div>
                    <div className="truncate text-[11px] text-gray-500">{c.match?.detail || (c.match?.name || c.profileName ? `${c.profileName && !c.match?.name ? `~${c.profileName} · ` : ""}${formatPhone(c.waId)}` : "Unknown contact")}</div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span className={`truncate text-xs ${c.unreadCount ? "text-gray-200" : "text-gray-400"}`}>{c.lastDirection === "out" && <span className="text-gray-500">You: </span>}{c.lastMessagePreview}</span>
                      {c.unreadCount > 0 && <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{c.unreadCount}</span>}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </aside>

        {/* Chat pane */}
        <section className={`min-h-0 min-w-0 flex-col bg-[#0b141a] ${activeId ? "flex" : "hidden md:flex"}`}>
          {!activeId ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gray-800"><MessageSquarePlus className="h-7 w-7 text-red-500" /></div>
              <div className="text-white font-medium">Select a conversation</div>
              <p className="max-w-sm text-sm text-gray-400">Every template SmartCare sends and every message customers send to your WhatsApp number shows up here. Only master admins can see this inbox.</p>
              <Button onClick={() => openTemplate(null)} className="mt-2 bg-red-600 hover:bg-red-700"><Send className="h-4 w-4 mr-2" />Send a template</Button>
            </div>
          ) : (
            <>
              <header className="flex items-center gap-3 border-b border-gray-700 bg-gray-800 px-4 py-3">
                <button onClick={() => setActiveId(null)} className="text-gray-400 hover:text-white md:hidden"><ArrowLeft className="h-5 w-5" /></button>
                {active && <Avatar name={activeName} kind={active.match?.kind ?? "unknown"} size="lg" />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold text-white">{activeName}</span>
                    {active && <KindBadge kind={active.match?.kind ?? "unknown"} />}
                  </div>
                  <div className="truncate text-xs text-gray-400">
                    {activeName !== formatPhone(activeId) ? formatPhone(activeId) : "Not in SmartCare records"}
                    {active?.match?.detail && ` · ${active.match.detail}`}
                    {active?.profileName && active.match?.name && active.profileName !== active.match.name && ` · WhatsApp name: ${active.profileName}`}
                  </div>
                </div>
                {/* Long form only from lg: on a tablet the list sits beside the chat, so this header is as narrow as on a phone. */}
                <div className={`hidden shrink-0 lg:flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] ${left ? "bg-emerald-500/10 text-emerald-300" : "bg-gray-700/60 text-gray-400"}`}>
                  {left ? <><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />Reply window · {left}</> : <><Lock className="h-3 w-3" />Reply window closed</>}
                </div>
                <Button size="sm" variant="outline" title="Send template" onClick={() => active && openTemplate({ waId: active.waId, name: activeName })} className="border-gray-600 bg-transparent text-white hover:bg-gray-700">
                  <FileText className="h-4 w-4 lg:mr-1.5" /><span className="sr-only lg:not-sr-only">Template</span>
                </Button>
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-8">
                {chatLoading && !messages.length && <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-gray-500" /></div>}
                {!chatLoading && !messages.length && <div className="p-8 text-center text-sm text-gray-500">No messages with this number yet.</div>}
                <div className="space-y-5">
                  {grouped.map((g) => (
                    <div key={g.day} className="space-y-3">
                      <div className="flex justify-center"><span className="rounded-md bg-gray-800/90 px-2.5 py-1 text-[11px] text-gray-400">{g.day}</span></div>
                      {g.items.map((m) => <MessageBubble key={m._id} m={m} />)}
                    </div>
                  ))}
                </div>
                <div ref={bottomRef} className="h-2" />
              </div>

              <footer className="border-t border-gray-700 bg-gray-800 p-3">
                {!active?.sessionOpen && (
                  <div className="mb-2 flex flex-col items-start justify-between gap-2 rounded-lg bg-gray-900/70 px-3 py-2 sm:flex-row sm:items-center">
                    <p className="text-[11px] text-gray-400">
                      <Lock className="mr-1 inline h-3 w-3" />
                      {active?.lastInboundAt ? "This contact's last message was over 24 hours ago, so WhatsApp will probably reject a free-form reply." : "No message from this contact has reached SmartCare yet, so WhatsApp may reject a free-form reply."} A template always works.
                    </p>
                    <Button size="sm" onClick={() => active && openTemplate({ waId: active.waId, name: activeName })} className="h-7 shrink-0 bg-red-600 hover:bg-red-700">
                      <FileText className="h-3.5 w-3.5 mr-1.5" />Send template
                    </Button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <Textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendText() } }}
                    aria-label="Type a message"
                    placeholder="Type a message…"
                    title="Enter to send, Shift+Enter for a new line"
                    rows={1}
                    className="min-h-[42px] max-h-40 resize-none bg-gray-900 border-gray-700 text-white"
                  />
                  <Button onClick={sendText} disabled={sending || !draft.trim()} className="h-[42px] bg-red-600 hover:bg-red-700">
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </Button>
                </div>
              </footer>
            </>
          )}
        </section>
      </div>

      <TemplateDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        recipient={templateRecipient}
        onSent={(waId) => { loadList(true); if (waId === activeId) loadChat(waId, true); else setActiveId(waId) }}
      />
    </div>
  )
}
