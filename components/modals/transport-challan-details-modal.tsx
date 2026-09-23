"use client"

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { FileText, Truck, User, PackageCheck, AlertCircle } from "lucide-react"

interface TransportChallanDetailsModalProps {
    challan: any
    onClose: () => void
}

const statusColors: Record<string, string> = {
    open: "bg-blue-600",
    sent: "bg-green-600",
    partially_received: "bg-orange-600",
    fully_received: "bg-purple-600",
    closed: "bg-gray-600",
}

const actionColors: Record<string, string> = {
    repaired: "bg-green-700",
    replaced: "bg-blue-700",
    returned_unrepaired: "bg-red-700",
}

function formatStatus(status?: string) {
    return (status || "open").replace(/_/g, " ").toUpperCase()
}

function formatDate(value?: string | Date | null) {
    if (!value) return "N/A"
    return new Date(value).toLocaleString()
}

export function TransportChallanDetailsModal({ challan, onClose }: TransportChallanDetailsModalProps) {
    const sortedItems = [...(challan.items || [])].sort((a, b) => {
        const aReceived = a.received ? 1 : 0
        const bReceived = b.received ? 1 : 0
        return bReceived - aReceived
    })

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-3">
                        <span>Transport Challan Details</span>
                        <Badge className={statusColors[challan.status] || "bg-gray-600"}>
                            {formatStatus(challan.status)}
                        </Badge>
                    </DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Full challan record for {challan.challanNumber}
                    </DialogDescription>
                </DialogHeader>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <Card className="bg-gray-800 border-gray-700 lg:col-span-2">
                        <CardHeader>
                            <CardTitle className="text-white text-base flex items-center gap-2">
                                <Truck className="h-4 w-4 text-blue-400" />
                                Challan Summary
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Challan Number</div>
                                <div className="font-mono text-white">{challan.challanNumber}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Service Center</div>
                                <div className="text-white">{challan.serviceCenterName}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Created At</div>
                                <div>{formatDate(challan.createdAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Created By</div>
                                <div>{challan.createdByName || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Last Updated</div>
                                <div>{formatDate(challan.updatedAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Total Items</div>
                                <div>{challan.items?.length || 0}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Received Items</div>
                                <div>{challan.items?.filter((item: any) => item.received).length || 0}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Weight</div>
                                <div>{challan.weight || "Not added"}</div>
                            </div>
                            {challan.dispatchDetails && (
                                <div className="md:col-span-2 rounded-md border border-gray-700 bg-gray-900/50 p-3 space-y-1">
                                    <div className="text-gray-400">Dispatch Details</div>
                                    <div>Sent On: {formatDate(challan.dispatchDetails.sentAt)}</div>
                                    <div>
                                        Mode:{" "}
                                        {challan.dispatchDetails.mode === "hand_carry"
                                            ? "Hand Carry"
                                            : "Courier"}
                                    </div>
                                    {challan.dispatchDetails.mode === "hand_carry" ? (
                                        <div>Person: {challan.dispatchDetails.personName || "N/A"}</div>
                                    ) : (
                                        <>
                                            <div>Courier: {challan.dispatchDetails.courierName || "N/A"}</div>
                                            <div>Docket: {challan.dispatchDetails.docketNumber || "N/A"}</div>
                                        </>
                                    )}
                                    <div>
                                        Total Courier Charge: Rs.{" "}
                                        {Number(challan.dispatchDetails.totalCourierCharge || 0).toFixed(2)}
                                    </div>
                                </div>
                            )}
                            <div className="md:col-span-2">
                                <div className="text-gray-400">Notes</div>
                                <div>{challan.notes || "No notes added."}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Documents</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">PDF Status</div>
                                <div>{challan.pdfUrl ? "Generated" : "Pending regeneration"}</div>
                            </div>
                            {challan.pdfUrl ? (
                                <Button asChild className="w-full bg-blue-600 hover:bg-blue-700">
                                    <a href={challan.pdfUrl} target="_blank" rel="noopener noreferrer">
                                        <FileText className="h-4 w-4 mr-2" />
                                        View Challan PDF
                                    </a>
                                </Button>
                            ) : (
                                <div className="text-yellow-400 text-xs">
                                    PDF is not available for this challan yet.
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>

                <Card className="bg-gray-800 border-gray-700">
                    <CardHeader>
                        <CardTitle className="text-white text-base flex items-center gap-2">
                            <PackageCheck className="h-4 w-4 text-emerald-400" />
                            Item Lifecycle
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {sortedItems.length === 0 ? (
                            <div className="text-sm text-gray-500">No items were added to this challan.</div>
                        ) : (
                            sortedItems.map((item: any, index: number) => (
                                <div key={`${item.serialNumber}-${index}`}>
                                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                                        <div className="space-y-2">
                                            <div className="text-white font-medium">{item.productName}</div>
                                            <div className="text-sm text-gray-400">{item.modelNo}</div>
                                            {item.replacementStockId ? (
                                                <div className="text-xs text-purple-400">Replacement stock (no RMA)</div>
                                            ) : (
                                                <>
                                                    <div className="text-xs text-gray-500">Customer: {item.customerName || "N/A"}</div>
                                                    <div className="text-xs text-gray-500">RMA: {item.rmaCode || "N/A"}</div>
                                                </>
                                            )}
                                            <div className="text-xs text-gray-500">Serial: {item.serialNumber}</div>
                                        </div>

                                        <div className="space-y-2 text-sm text-gray-300">
                                            <div>
                                                <span className="text-gray-400">Problem</span>
                                                <div>{item.problemDescription || "N/A"}</div>
                                            </div>
                                            <div>
                                                <span className="text-gray-400">Starting Status</span>
                                                <div>{formatStatus(item.startingStatus)}</div>
                                            </div>
                                            <div>
                                                <span className="text-gray-400">Receipt State</span>
                                                <div>{item.received ? "Received" : "Awaiting return"}</div>
                                            </div>
                                        </div>

                                        <div className="space-y-2 text-sm text-gray-300">
                                            {item.receiveDetails ? (
                                                <>
                                                    <div className="flex items-center gap-2">
                                                        <Badge className={actionColors[item.receiveDetails.action] || "bg-gray-700"}>
                                                            {formatStatus(item.receiveDetails.action)}
                                                        </Badge>
                                                        <span className="text-xs text-gray-400">{formatDate(item.receiveDetails.receivedAt)}</span>
                                                    </div>
                                                    <div>
                                                        <span className="text-gray-400">Repair Cost</span>
                                                        <div>{item.receiveDetails.repairCost ? `Rs. ${item.receiveDetails.repairCost}` : "Rs. 0"}</div>
                                                    </div>
                                                    <div>
                                                        <span className="text-gray-400">Returned Serial</span>
                                                        <div>{item.receiveDetails.newSerialNumber || item.serialNumber}</div>
                                                    </div>
                                                    {(item.receiveDetails.inboundCourierCharge != null ||
                                                        item.receiveDetails.courierName ||
                                                        item.receiveDetails.personName) && (
                                                        <div>
                                                            <span className="text-gray-400">Return Logistics</span>
                                                            <div>
                                                                {item.receiveDetails.receiveMode === "hand_carry"
                                                                    ? `Hand carry by ${item.receiveDetails.personName || "N/A"}`
                                                                    : `${item.receiveDetails.courierName || "Courier"} / ${item.receiveDetails.docketNumber || "No docket"}`}
                                                            </div>
                                                            <div>
                                                                Allocated courier: Rs.{" "}
                                                                {Number(item.receiveDetails.inboundCourierCharge || 0).toFixed(2)}
                                                            </div>
                                                        </div>
                                                    )}
                                                    <div>
                                                        <span className="text-gray-400">Remarks</span>
                                                        <div>{item.receiveDetails.remarks || "No remarks"}</div>
                                                    </div>
                                                    {!!item.receiveReversalHistory?.length && (
                                                        <div>
                                                            <span className="text-gray-400">Reversal History</span>
                                                            <div className="text-xs text-yellow-400">
                                                                {item.receiveReversalHistory.length} reversal
                                                                {item.receiveReversalHistory.length > 1 ? "s" : ""} recorded.
                                                            </div>
                                                        </div>
                                                    )}
                                                </>
                                            ) : (
                                                <div className="flex items-start gap-2 rounded-md border border-dashed border-gray-700 bg-gray-900/50 p-3 text-gray-400">
                                                    <AlertCircle className="h-4 w-4 mt-0.5 text-yellow-400 shrink-0" />
                                                    <span>This item has not been received back from the service center yet.</span>
                                                </div>
                                            )}
                                            {!item.receiveDetails && !!item.receiveReversalHistory?.length && (
                                                <div className="text-xs text-yellow-400">
                                                    Last reversal: {formatDate(item.receiveReversalHistory[item.receiveReversalHistory.length - 1]?.reversedAt)}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    {index < sortedItems.length - 1 && <Separator className="bg-gray-700 mt-4" />}
                                </div>
                            ))
                        )}
                    </CardContent>
                </Card>
            </DialogContent>
        </Dialog>
    )
}
