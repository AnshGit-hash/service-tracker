"use client"

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { FileText, MapPin, Phone, User, Wrench } from "lucide-react"

interface OnSiteDetailsModalProps {
    request: any
    onClose: () => void
}

const statusColors: Record<string, string> = {
    open: "bg-blue-600",
    assigned: "bg-cyan-600",
    engineer_en_route: "bg-yellow-600",
    work_in_progress: "bg-purple-600",
    on_hold: "bg-orange-600",
    closed: "bg-green-600",
    cancelled: "bg-gray-600",
}

function formatStatus(status: string) {
    return status.replace(/_/g, " ").toUpperCase()
}

function formatDate(value?: string | Date | null) {
    if (!value) return "N/A"
    return new Date(value).toLocaleString()
}

function renderList(items?: string[]) {
    if (!items || items.length === 0) return "N/A"
    return items.join(", ")
}

export function OnSiteDetailsModal({ request, onClose }: OnSiteDetailsModalProps) {
    const sortedLogs = [...(request.logs || [])].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-3">
                        <span>On-Site Request Details</span>
                        <Badge className={statusColors[request.status] || "bg-gray-600"}>
                            {formatStatus(request.status)}
                        </Badge>
                    </DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Full lifecycle and service details for ticket {request.ticketId}
                    </DialogDescription>
                </DialogHeader>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Customer</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div className="flex items-start gap-2">
                                <User className="h-4 w-4 mt-0.5 text-blue-400 shrink-0" />
                                <div>
                                    <div className="text-white font-medium">{request.customerDetails?.name || "N/A"}</div>
                                </div>
                            </div>
                            <div className="flex items-start gap-2">
                                <Phone className="h-4 w-4 mt-0.5 text-green-400 shrink-0" />
                                <div>{request.customerDetails?.phone || "N/A"}</div>
                            </div>
                            {request.customerDetails?.alternatePhone && (
                                <div className="flex items-start gap-2">
                                    <Phone className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" />
                                    <div>Alt: {request.customerDetails.alternatePhone}</div>
                                </div>
                            )}
                            <div className="flex items-start gap-2">
                                <MapPin className="h-4 w-4 mt-0.5 text-yellow-400 shrink-0" />
                                <div>{request.customerDetails?.address || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Pincode</div>
                                <div>{request.customerDetails?.pincode || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Product</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Product</div>
                                <div className="text-white font-medium">{request.productDetails?.name || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Model</div>
                                <div>{request.productDetails?.model || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Serial Number</div>
                                <div>{request.productDetails?.serialNumber || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Reported Issue</div>
                                <div>{request.productDetails?.problemDescription || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Assignment</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Engineer</div>
                                <div className="text-white font-medium">{request.assignedEngineerName || "Unassigned"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Engineer Phone</div>
                                <div>{request.assignedEngineerPhone || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Engineer Area</div>
                                <div>{request.assignedEngineerArea || request.assignmentDetails?.engineerArea || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Engineer Pincode</div>
                                <div>{request.assignedEngineerPincode || request.assignmentDetails?.engineerPincode || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Assigned At</div>
                                <div>{formatDate(request.assignmentDetails?.assignedAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Expected Visit</div>
                                <div>{formatDate(request.assignmentDetails?.expectedVisitAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Assignment Notes</div>
                                <div>{request.assignmentDetails?.assignmentNotes || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader>
                            <CardTitle className="text-white text-base">System State</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Biller Name</div>
                                <div>{request.billingDetails?.billerName || "N/A"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Billing Date</div>
                                <div>{formatDate(request.billingDetails?.billingDate)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Created</div>
                                <div>{formatDate(request.createdAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Last Updated</div>
                                <div>{formatDate(request.updatedAt)}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Pending OTP</div>
                                <div>{request.pendingOtp ? `Yes, expires ${formatDate(request.pendingOtp.expiry)}` : "No"}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Escalated To RMA</div>
                                <div>{request.escalatedToRma || "No"}</div>
                            </div>
                            {request.fsrUrl && (
                                <div className="pt-2">
                                    <Button asChild className="bg-green-600 hover:bg-green-700">
                                        <a href={request.fsrUrl} target="_blank" rel="noopener noreferrer">
                                            <FileText className="h-4 w-4 mr-2" />
                                            View FSR PDF
                                        </a>
                                    </Button>
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>

                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader>
                        <CardTitle className="text-white text-base">Closure Details</CardTitle>
                    </CardHeader>
                    <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-300">
                        <div>
                            <div className="text-gray-400">Faulty Parts</div>
                            <div>{request.closureDetails?.faultyParts || "N/A"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Replaced Parts</div>
                            <div>{request.closureDetails?.replacedParts || "N/A"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Faulty Parts List</div>
                            <div>{renderList(request.closureDetails?.faultyPartsList)}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Replaced Parts List</div>
                            <div>{renderList(request.closureDetails?.replacedPartsList)}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Service Charge</div>
                            <div>{request.closureDetails?.serviceCharge ? `Rs. ${request.closureDetails.serviceCharge}` : "Rs. 0"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Visit Outcome</div>
                            <div>{request.closureDetails?.visitOutcome || "N/A"}</div>
                        </div>
                        <div className="md:col-span-2">
                            <div className="text-gray-400">Resolution Summary</div>
                            <div>{request.closureDetails?.resolutionSummary || "N/A"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Follow Up Required</div>
                            <div>{request.closureDetails?.followUpRequired ? "Yes" : "No"}</div>
                        </div>
                        <div>
                            <div className="text-gray-400">Hold Reason</div>
                            <div>{request.closureDetails?.holdReason || "N/A"}</div>
                        </div>
                        <div className="md:col-span-2">
                            <div className="text-gray-400">Follow Up Notes</div>
                            <div>{request.closureDetails?.followUpNotes || "N/A"}</div>
                        </div>
                    </CardContent>
                </Card>

                {request.escalationDetails && (
                    <Card className="bg-gray-800 border-gray-700 mt-4">
                        <CardHeader>
                            <CardTitle className="text-white text-base">Escalation Details</CardTitle>
                        </CardHeader>
                        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-gray-300">
                            <div>
                                <div className="text-gray-400">Escalation Code</div>
                                <div className="text-orange-400 font-medium">{request.escalationDetails.escalationCode}</div>
                            </div>
                            <div>
                                <div className="text-gray-400">Escalated At</div>
                                <div>{formatDate(request.escalationDetails.escalatedAt)}</div>
                            </div>
                            <div className="md:col-span-2">
                                <div className="text-gray-400">Reason</div>
                                <div>{request.escalationDetails.reason}</div>
                            </div>
                            <div className="md:col-span-2">
                                <div className="text-gray-400">Notes</div>
                                <div>{request.escalationDetails.notes || "N/A"}</div>
                            </div>
                        </CardContent>
                    </Card>
                )}

                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader>
                        <CardTitle className="text-white text-base flex items-center gap-2">
                            <Wrench className="h-4 w-4 text-blue-400" />
                            Lifecycle Timeline
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {sortedLogs.length === 0 ? (
                            <div className="text-sm text-gray-500">No lifecycle logs available.</div>
                        ) : (
                            sortedLogs.map((log, index) => (
                                <div key={`${log.updatedAt}-${index}`}>
                                    <div className="flex items-start justify-between gap-4">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <Badge className={statusColors[log.status] || "bg-gray-600"}>
                                                    {formatStatus(log.status)}
                                                </Badge>
                                                <span className="text-sm text-gray-400">{formatDate(log.updatedAt)}</span>
                                            </div>
                                            <div className="text-sm text-white mt-2">{log.notes || "No notes provided."}</div>
                                            {log.metadata && (
                                                <pre className="mt-2 text-xs text-gray-400 whitespace-pre-wrap break-words bg-gray-900/60 p-3 rounded-md border border-gray-700">
{JSON.stringify(log.metadata, null, 2)}
                                                </pre>
                                            )}
                                        </div>
                                    </div>
                                    {index < sortedLogs.length - 1 && <Separator className="bg-gray-700 mt-4" />}
                                </div>
                            ))
                        )}
                    </CardContent>
                </Card>
            </DialogContent>
        </Dialog>
    )
}
