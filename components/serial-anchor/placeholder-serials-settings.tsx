"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"

const MAX_VALUES = 500
const MAX_LENGTH = 64
const ENDPOINT = "/api/firm-admin/serial-anchors/placeholders"

/** The built-in rules (architecture 16.3), always shown read-only. The server list, when it sends one, is shown too. */
const BUILT_IN_RULES = [
    "Fewer than 3 characters",
    "Only zeros, dashes or spaces",
    "Words such as NA, N/A, NIL, NONE, UNKNOWN, NOT KNOWN, NO SERIAL, NO SN, NO S/N, CHANGE SN, CHANGE STOCK, SEM STOCK, CARD CHANGE, HOLD",
    "One digit repeated (2222, 99999)",
    "An ascending run of 5 or more digits from 0 or 1 (12345, 123456789)",
    "4 or more zeros followed by at most 2 digits (000000000001)",
]

const normalize = (v: string) => v.trim().replace(/\s+/g, " ").toUpperCase()
const asStrings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [])

/** Firm admin: the firm's own list of serial values that never get a saved purchase date. */
/** Renders nothing (and never calls the endpoint) while Serial Purchase-Date Tracking is off. */
export function PlaceholderSerialsSettings() {
    const { isModuleOn } = useEntitlements()
    return isModuleOn("serial-anchors") ? <PlaceholderSerialsSettingsBody /> : null
}

function PlaceholderSerialsSettingsBody() {
    const { toast } = useToast()
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState<string[]>([])
    const [values, setValues] = useState<string[]>([])
    const [builtIn, setBuiltIn] = useState<string[]>([])
    const [draft, setDraft] = useState("")
    const [draftError, setDraftError] = useState<string | null>(null)
    const [inert, setInert] = useState<number | null>(null)

    const load = useCallback(async () => {
        setLoading(true)
        setLoadError(null)
        try {
            const res = await fetch(ENDPOINT)
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data?.error || "Could not load the list.")
            const list = asStrings(data.values)
            setSaved(list)
            setValues(list)
            setBuiltIn(asStrings(data.builtIn ?? data.builtin ?? data.defaults))
        } catch (e: unknown) {
            setLoadError((e as Error)?.message || "Could not load the list.")
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => { load() }, [load]) // eslint-disable-line react-hooks/set-state-in-effect

    const add = () => {
        const v = normalize(draft)
        if (!v) return
        if (v.length > MAX_LENGTH) return setDraftError(`Use at most ${MAX_LENGTH} characters.`)
        if (values.includes(v)) return setDraftError("This value is already in the list.")
        if (values.length >= MAX_VALUES) return setDraftError(`The list can hold at most ${MAX_VALUES} values.`)
        setValues((prev) => [...prev, v])
        setDraft("")
        setDraftError(null)
    }

    const dirty = values.length !== saved.length || values.some((v, i) => v !== saved[i])

    const save = async () => {
        setSaving(true)
        try {
            const res = await fetch(ENDPOINT, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values }) })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data?.error || "Could not save the list.")
            const list = Array.isArray(data.values) ? asStrings(data.values) : values
            setSaved(list)
            setValues(list)
            setInert(typeof data.inertAnchors === "number" ? data.inertAnchors : null)
            toast({ title: "Placeholder list saved" })
        } catch (e: unknown) {
            toast({ title: "Not saved", description: (e as Error)?.message || "Could not save the list.", variant: "destructive" })
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="space-y-4 text-sm">
            <p className="text-gray-300">
                Serial values that mean &quot;no real serial&quot;. They never get a saved purchase date. Adding a value switches off its saved date right away; removing it brings the date back.
            </p>

            {loading && <p className="flex items-center gap-2 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…</p>}
            {loadError && (
                <div role="alert" className="text-red-300">
                    {loadError} <Button type="button" variant="link" size="sm" className="text-blue-400 px-1" onClick={load}>Try again</Button>
                </div>
            )}

            {!loading && !loadError && (
                <>
                    <div className="space-y-2">
                        <Label htmlFor="placeholder-new" className="text-white">Your firm&apos;s values ({values.length}/{MAX_VALUES})</Label>
                        <div className="flex gap-2">
                            <Input
                                id="placeholder-new"
                                value={draft}
                                maxLength={MAX_LENGTH + 10}
                                onChange={(e) => { setDraft(e.target.value); setDraftError(null) }}
                                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add() } }}
                                placeholder="For example SEM STOCK"
                                aria-describedby="placeholder-new-error"
                                className="bg-gray-700 border-gray-600 text-white"
                            />
                            <Button type="button" onClick={add} disabled={!draft.trim()} className="shrink-0"><Plus className="h-4 w-4 mr-1" aria-hidden="true" /> Add</Button>
                        </div>
                        <p id="placeholder-new-error" role="alert" className="text-xs text-red-300 min-h-[1rem]">{draftError}</p>
                        {values.length === 0 ? (
                            <p className="text-gray-400">No values added yet. Only the built-in list applies.</p>
                        ) : (
                            <ul className="flex flex-wrap gap-2 max-h-48 overflow-y-auto" aria-label="Placeholder values for your firm">
                                {values.map((v) => (
                                    <li key={v} className="inline-flex items-center gap-1 rounded border border-gray-600 bg-gray-900 pl-2 pr-1 py-0.5 font-mono text-xs text-gray-100">
                                        {v}
                                        <button type="button" onClick={() => setValues((prev) => prev.filter((x) => x !== v))} aria-label={`Remove ${v}`} className="rounded p-0.5 hover:bg-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400">
                                            <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    <div className="flex items-center gap-3">
                        <Button type="button" onClick={save} disabled={!dirty || saving}>
                            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />} Save list
                        </Button>
                        {dirty && !saving && <span className="text-xs text-amber-300">Unsaved changes</span>}
                    </div>
                    <div role="status" aria-live="polite">
                        {inert !== null && !dirty && (
                            <p className="text-green-300">{inert === 1 ? "1 anchor became inactive." : `${inert} anchors became inactive.`}</p>
                        )}
                    </div>

                    <div className="space-y-1 rounded border border-gray-700 bg-gray-900/50 p-3">
                        <h4 className="text-white font-medium">Built-in list (all firms, read-only)</h4>
                        <ul className="list-disc pl-5 text-xs text-gray-300 space-y-0.5">
                            {BUILT_IN_RULES.map((r) => <li key={r}>{r}</li>)}
                        </ul>
                        {builtIn.length > 0 && (
                            <p className="pt-1 text-xs font-mono text-gray-400 break-words">{builtIn.join(", ")}</p>
                        )}
                    </div>
                </>
            )}
        </div>
    )
}
