"use client"

import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Loader2 } from "lucide-react"

interface DailyReportModalProps {
  onClose: () => void;
}

interface NewRequestSummary {
  rmaCode: string;
  customerName: string;
  productsSummary: string;
}

interface TodayStatusUpdate {
  rmaCode: string;
  serialNumber: string;
  productName: string;
  newStatus: string;
  updatedBy: string;
}

// The backend (/api/firm-admin/reports/daily) and the mobile app's "Today's
// report" sheet (report_sheets.dart) have existed for a while; the website
// just never had a button for it.
export function DailyReportModal({ onClose }: DailyReportModalProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [newRequests, setNewRequests] = useState<NewRequestSummary[]>([])
  const [todaysUpdates, setTodaysUpdates] = useState<TodayStatusUpdate[]>([])

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/firm-admin/reports/daily")
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || "Failed to load report")
        setNewRequests(data.newRequests || [])
        setTodaysUpdates(data.todaysUpdates || [])
      } catch (e: any) {
        setError(e.message || "Failed to load report")
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-gray-800 border-gray-700 text-white max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Today&apos;s report</DialogTitle>
          <DialogDescription className="text-gray-400">New requests and status updates logged today.</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>
        ) : error ? (
          <p className="text-sm text-red-400">{error}</p>
        ) : (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-gray-300 mb-2">New requests</h3>
              {newRequests.length === 0 ? (
                <p className="text-xs text-gray-500">None yet today.</p>
              ) : (
                <div className="space-y-1.5">
                  {newRequests.map((r, i) => (
                    <div key={i} className="flex justify-between text-sm border-b border-gray-700/60 pb-1.5">
                      <span className="font-mono text-gray-200">{r.rmaCode}</span>
                      <span className="text-gray-400 text-right">{r.customerName} — {r.productsSummary}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-gray-300 mb-2">Today&apos;s status updates</h3>
              {todaysUpdates.length === 0 ? (
                <p className="text-xs text-gray-500">No updates yet today.</p>
              ) : (
                <div className="space-y-1.5">
                  {todaysUpdates.map((u, i) => (
                    <div key={i} className="flex justify-between text-sm border-b border-gray-700/60 pb-1.5">
                      <span className="font-mono text-gray-200">{u.rmaCode} · {u.serialNumber}</span>
                      <span className="text-gray-400 text-right">{u.newStatus.replace(/_/g, " ")} — {u.updatedBy}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
