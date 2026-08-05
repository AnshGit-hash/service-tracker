"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Loader2, RefreshCw, IndianRupee } from "lucide-react"
import { useToast } from "@/hooks/use-toast"

export function CollectionsReportView() {
  const { toast } = useToast()
  const [loading, setLoading] = useState(true)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [report, setReport] = useState<any>(null)

  const load = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (from) params.set("from", from)
      if (to) params.set("to", to)
      const res = await fetch(`/api/firm-admin/reports/collections?${params}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to load report")
      setReport(data)
    } catch (e: any) {
      toast({ title: "Error", description: e.message, variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-end gap-3">
        <div className="space-y-1">
          <Label className="text-white">From</Label>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
        </div>
        <div className="space-y-1">
          <Label className="text-white">To</Label>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
        </div>
        <Button onClick={load} disabled={loading} className="bg-red-600 hover:bg-red-700">
          {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <RefreshCw className="h-4 w-4 mr-2" />}
          Load Report
        </Button>
      </div>

      {loading && !report ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="bg-gray-800 border-gray-700">
              <CardHeader className="pb-2"><CardTitle className="text-sm text-gray-300">Total Collected</CardTitle></CardHeader>
              <CardContent className="text-2xl font-bold text-green-400 flex items-center gap-1">
                <IndianRupee className="h-5 w-5" />{(report?.totalCollected || 0).toFixed(2)}
              </CardContent>
            </Card>
            <Card className="bg-gray-800 border-gray-700">
              <CardHeader className="pb-2"><CardTitle className="text-sm text-gray-300">Payments</CardTitle></CardHeader>
              <CardContent className="text-2xl font-bold text-white">{report?.paymentCount || 0}</CardContent>
            </Card>
            <Card className="bg-gray-800 border-gray-700">
              <CardHeader className="pb-2"><CardTitle className="text-sm text-gray-300">Customers Paid</CardTitle></CardHeader>
              <CardContent className="text-2xl font-bold text-white">{report?.byCustomer?.length || 0}</CardContent>
            </Card>
          </div>

          <Card className="bg-gray-800 border-gray-700">
            <CardHeader><CardTitle className="text-white">By Customer</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="border-gray-700">
                    <TableHead className="text-white">Customer</TableHead>
                    <TableHead className="text-white">Phone</TableHead>
                    <TableHead className="text-white">Payments</TableHead>
                    <TableHead className="text-white">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(report?.byCustomer || []).map((row: any, i: number) => (
                    <TableRow key={i} className="border-gray-700">
                      <TableCell className="text-white">{row.customerName}</TableCell>
                      <TableCell className="text-gray-300">{row.phone}</TableCell>
                      <TableCell className="text-gray-300">{row.payments}</TableCell>
                      <TableCell className="text-green-400 font-semibold">₹{Number(row.total).toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                  {(report?.byCustomer || []).length === 0 && (
                    <TableRow><TableCell colSpan={4} className="text-center text-gray-400">No collections in this range.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="bg-gray-800 border-gray-700">
            <CardHeader><CardTitle className="text-white">Payment Ledger</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="border-gray-700">
                    <TableHead className="text-white">Date</TableHead>
                    <TableHead className="text-white">RMA</TableHead>
                    <TableHead className="text-white">Customer</TableHead>
                    <TableHead className="text-white">Mode</TableHead>
                    <TableHead className="text-white">Amount</TableHead>
                    <TableHead className="text-white">Collected By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(report?.payments || []).map((row: any, i: number) => (
                    <TableRow key={i} className="border-gray-700">
                      <TableCell className="text-gray-300">{new Date(row.collectedAt).toLocaleString()}</TableCell>
                      <TableCell className="text-white">{row.rmaCode}</TableCell>
                      <TableCell className="text-gray-300">{row.customerName}</TableCell>
                      <TableCell className="text-gray-300 capitalize">{String(row.paymentMode || "").replace(/_/g, " ")}</TableCell>
                      <TableCell className="text-green-400">₹{Number(row.amount).toFixed(2)}</TableCell>
                      <TableCell className="text-gray-300">{row.collectedBy}</TableCell>
                    </TableRow>
                  ))}
                  {(report?.payments || []).length === 0 && (
                    <TableRow><TableCell colSpan={6} className="text-center text-gray-400">No payments found.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
