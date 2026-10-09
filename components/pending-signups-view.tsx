"use client"

import { useEffect, useState, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CheckCircle, XCircle } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

export interface PendingRegistration {
  userId: string
  firmId?: string
  role: "firmAdmin" | "service-center"
  adminName: string
  adminEmail: string
  adminPhone: string
  firmName?: string
  firmEmail?: string
  firmPhone?: string
  address?: string
  website?: string
  createdAt?: string
}

interface Props {
  /** Called whenever the list is (re)loaded so the parent can show a count badge. */
  onCountChange?: (count: number) => void
  /** Called after an approve, so the parent can refresh firms / admins lists. */
  onApproved?: () => void
}

type Action = { kind: "approve" | "reject"; item: PendingRegistration }

async function postDecision(userId: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/master-admin/pending-registrations/${encodeURIComponent(userId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    let message = data?.error || "Request failed."
    if (res.status === 429) {
      const wait = data?.retryAfterSeconds ?? res.headers.get("Retry-After")
      message = `Too many attempts. ${wait ? `Try again in ${wait} seconds.` : "Please try again shortly."}`
    } else if (res.status === 409) {
      message = data?.error || "This registration was already processed or conflicts with an existing record."
    } else if (res.status === 404) {
      message = data?.error || "This sign-up is no longer pending."
    }
    throw new Error(message)
  }
  return data as { message?: string }
}

export function PendingSignupsView({ onCountChange, onApproved }: Props) {
  const { toast } = useToast()
  const [items, setItems] = useState<PendingRegistration[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [action, setAction] = useState<Action | null>(null)

  const [months, setMonths] = useState("")
  const [amount, setAmount] = useState("")
  const [mode, setMode] = useState("")
  const [referenceId, setReferenceId] = useState("")
  const [reason, setReason] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch("/api/master-admin/pending-registrations")
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || "Failed to load pending sign-ups.")
      const list = Array.isArray(data) ? (data as PendingRegistration[]) : []
      setItems(list)
      onCountChange?.(list.length)
    } catch (e: any) {
      setLoadError(e.message || "Failed to load pending sign-ups.")
    } finally {
      setLoading(false)
    }
  }, [onCountChange])

  useEffect(() => { load() }, [load])

  const openDialog = (kind: Action["kind"], item: PendingRegistration) => {
    setMonths(""); setAmount(""); setMode(""); setReferenceId(""); setReason(""); setDialogError(null)
    setAction({ kind, item })
  }
  const closeDialog = () => { if (!submitting) setAction(null) }

  const submit = async () => {
    if (!action) return
    setDialogError(null)
    const body: Record<string, unknown> = { action: action.kind }

    if (action.kind === "approve") {
      if (months.trim() !== "") {
        const m = Number(months)
        if (!Number.isInteger(m) || m < 1 || m > 120) {
          setDialogError("Subscription validity must be a whole number of months between 1 and 120.")
          return
        }
        body.subscriptionValidity = m
      }
      if (amount.trim() !== "") {
        const a = Number(amount)
        if (!Number.isFinite(a) || a < 0) {
          setDialogError("Initial payment must be a non-negative number.")
          return
        }
        if (a > 0) {
          body.initialPayment = {
            amount: a,
            ...(mode.trim() ? { mode: mode.trim() } : {}),
            ...(referenceId.trim() ? { referenceId: referenceId.trim() } : {}),
          }
        }
      }
    } else if (reason.trim()) {
      body.reason = reason.trim()
    }

    setSubmitting(true)
    try {
      const data = await postDecision(action.item.userId, body)
      toast({
        title: action.kind === "approve" ? "Sign-up approved" : "Sign-up rejected",
        description: data.message,
      })
      const wasApprove = action.kind === "approve"
      setAction(null)
      await load()
      if (wasApprove) onApproved?.()
    } catch (e: any) {
      setDialogError(e.message || "Something went wrong.")
    } finally {
      setSubmitting(false)
    }
  }

  const typeLabel = (role: string) => (role === "service-center" ? "Service Center" : "Firm")

  return (
    <>
      <Card className="bg-gray-800 border-gray-700">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-white">Pending Sign-ups</CardTitle>
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">
            {loading ? "Loading..." : "Refresh"}
          </Button>
        </CardHeader>
        <CardContent>
          {loadError && <p role="alert" className="mb-4 text-sm text-red-400">{loadError}</p>}
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-gray-700/50 border-gray-700">
                <TableHead className="text-white">Signed up</TableHead>
                <TableHead className="text-white">Name</TableHead>
                <TableHead className="text-white">Firm</TableHead>
                <TableHead className="text-white">Type</TableHead>
                <TableHead className="text-white">Email</TableHead>
                <TableHead className="text-white">Phone</TableHead>
                <TableHead className="text-white">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((p) => (
                <TableRow key={p.userId} className="hover:bg-gray-700/50 border-gray-700">
                  <TableCell className="text-gray-300">{p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "N/A"}</TableCell>
                  <TableCell className="text-gray-300">{p.adminName}</TableCell>
                  <TableCell className="text-gray-300">
                    <div>{p.firmName || "N/A"}</div>
                    {p.address && <div className="text-xs text-gray-500 max-w-[200px] truncate">{p.address}</div>}
                  </TableCell>
                  <TableCell><Badge variant="outline" className="text-gray-300 border-gray-500">{typeLabel(p.role)}</Badge></TableCell>
                  <TableCell className="text-gray-300">{p.adminEmail}</TableCell>
                  <TableCell className="text-gray-300">{p.adminPhone}</TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => openDialog("approve", p)} className="bg-green-600 hover:bg-green-700"><CheckCircle className="h-4 w-4 mr-1" />Approve</Button>
                      <Button size="sm" variant="outline" onClick={() => openDialog("reject", p)} className="border-red-600 text-red-400 hover:bg-red-900/20 bg-transparent"><XCircle className="h-4 w-4 mr-1" />Reject</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && !loadError && items.length === 0 && (
                <TableRow><TableCell colSpan={7} className="text-center text-gray-500">No pending sign-ups.</TableCell></TableRow>
              )}
              {loading && items.length === 0 && (
                <TableRow><TableCell colSpan={7} className="text-center text-gray-500">Loading...</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!action} onOpenChange={(open) => { if (!open) closeDialog() }}>
        <DialogContent className="bg-gray-800 border-gray-700 text-white">
          {action && (
            <>
              <DialogHeader>
                <DialogTitle>{action.kind === "approve" ? "Approve sign-up" : "Reject sign-up"}</DialogTitle>
                <DialogDescription className="text-gray-400">
                  {action.kind === "approve"
                    ? `Activate ${action.item.firmName || action.item.adminName} (${typeLabel(action.item.role)}). The admin will be able to sign in immediately.`
                    : `Reject ${action.item.firmName || action.item.adminName}? The records are kept but this account will never be able to sign in.`}
                </DialogDescription>
              </DialogHeader>

              {action.kind === "approve" ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="ps-months">Subscription validity (months, 1-120)</Label>
                    <Input id="ps-months" type="number" min={1} max={120} step={1} value={months} onChange={(e) => setMonths(e.target.value)} placeholder="Leave blank for default 30-day trial" className="bg-gray-700 border-gray-600 text-white" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ps-amount">Initial payment amount (optional)</Label>
                    <Input id="ps-amount" type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                  </div>
                  {amount.trim() !== "" && Number(amount) > 0 && (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="ps-mode">Payment mode</Label>
                        <Input id="ps-mode" value={mode} onChange={(e) => setMode(e.target.value)} placeholder="cash" maxLength={40} className="bg-gray-700 border-gray-600 text-white" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="ps-ref">Reference ID</Label>
                        <Input id="ps-ref" value={referenceId} onChange={(e) => setReferenceId(e.target.value)} maxLength={120} className="bg-gray-700 border-gray-600 text-white" />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="ps-reason">Reason (optional)</Label>
                  <Textarea id="ps-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className="bg-gray-700 border-gray-600 text-white" />
                </div>
              )}

              {dialogError && <p role="alert" className="text-sm text-red-400">{dialogError}</p>}

              <DialogFooter>
                <Button variant="outline" onClick={closeDialog} disabled={submitting} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                <Button onClick={submit} disabled={submitting} className={action.kind === "approve" ? "bg-green-600 hover:bg-green-700" : "bg-red-600 hover:bg-red-700"}>
                  {submitting ? "Saving..." : action.kind === "approve" ? "Approve" : "Confirm reject"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
