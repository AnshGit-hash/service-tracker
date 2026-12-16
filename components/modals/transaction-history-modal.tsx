"use client"

import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Download, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { format } from "date-fns"

interface TransactionHistoryModalProps {
  firm: { id: string; name: string };
  onClose: () => void;
}

interface Transaction {
  _id: string;
  amount: number;
  paymentMode: string;
  createdAt: string;
  durationMonths: number;
  systemTransactionId: string;
  receiptUrl?: string;
  status: string;
}

export function TransactionHistoryModal({ firm, onClose }: TransactionHistoryModalProps) {
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const res = await fetch(`/api/master-admin/transactions?firmId=${firm.id}`)
        if (res.ok) {
          const data = await res.json()
          setTransactions(data)
        }
      } catch (error) {
        console.error("Failed to fetch transaction history", error)
      } finally {
        setLoading(false)
      }
    }

    if (firm.id) {
        fetchHistory()
    }
  }, [firm.id])

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="bg-gray-800 text-white border-gray-700 max-w-4xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Transaction History</DialogTitle>
          <DialogDescription className="text-gray-400">
            Subscription payment records for <span className="text-white font-medium">{firm.name}</span>
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-red-500" />
          </div>
        ) : (
          <div className="mt-4">
            <Table>
              <TableHeader>
                <TableRow className="border-gray-700 hover:bg-gray-700/50">
                  <TableHead className="text-gray-300">Date</TableHead>
                  <TableHead className="text-gray-300">Transaction ID</TableHead>
                  <TableHead className="text-gray-300">Amount</TableHead>
                  <TableHead className="text-gray-300">Mode</TableHead>
                  <TableHead className="text-gray-300">Duration</TableHead>
                  <TableHead className="text-gray-300">Receipt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.length === 0 ? (
                  <TableRow className="border-gray-700 hover:bg-gray-700/50">
                    <TableCell colSpan={6} className="text-center text-gray-400 py-8">
                      No transactions found for this firm.
                    </TableCell>
                  </TableRow>
                ) : (
                  transactions.map((txn) => (
                    <TableRow key={txn._id} className="border-gray-700 hover:bg-gray-700/50">
                      <TableCell className="text-gray-300">
                        {format(new Date(txn.createdAt), "dd MMM yyyy")}
                      </TableCell>
                      <TableCell className="text-gray-300 font-mono text-xs">
                        {txn.systemTransactionId}
                      </TableCell>
                      <TableCell className="text-green-400 font-medium">
                        ₹{txn.amount}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="border-gray-600 text-gray-300 capitalize">
                          {(txn.paymentMode ?? '').replace(/_/g, ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-gray-300">
                        {txn.durationMonths} Month{txn.durationMonths > 1 ? 's' : ''}
                      </TableCell>
                      <TableCell>
                        {txn.receiptUrl ? (
                          <Button
                            asChild
                            variant="ghost"
                            size="sm"
                            className="h-8 text-blue-400 hover:text-blue-300 hover:bg-blue-400/10"
                          >
                            <a href={txn.receiptUrl} target="_blank" rel="noopener noreferrer">
                              <Download className="h-4 w-4 mr-2" />
                              Receipt
                            </a>
                          </Button>
                        ) : (
                          <span className="text-gray-500 text-xs italic">Not available</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}