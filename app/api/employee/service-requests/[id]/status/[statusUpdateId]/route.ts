import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import jsPDF from "jspdf";
import autoTable from 'jspdf-autotable';
import * as Minio from "minio";

// --- MinIO Client Setup ---
const minioClient = new Minio.Client({
    endPoint: '127.0.0.1',
    port: 9000,
    useSSL: false,
    accessKey: 'smartcare',
    secretKey: 'Dksgkp@#135@#'
});

// --- START: ADDED WHATSAPP HELPER FUNCTION ---
async function sendWhatsAppMessage(payload: any) {
    try {
        let phoneNumber = String(payload.phoneNumber).replace(/\D/g, '');
        if (phoneNumber.length === 10) {
            phoneNumber = '91' + phoneNumber;
        }
        payload.phoneNumber = phoneNumber;
        await fetch("https://backend.chatmitra.com/api/client/send_template", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer 5a97802f1aa1d4a8aa6cce73bd426d29:94f42d60981ddb85d89cb7da408371679df8c677a3d361418a86b4a6a44359dfd0ea4a4ae5c670ac67e7177242b78cbf85f06323b3515b418bbc15cc9852e5ef42162d991ce440eaed52818b2b77ab88c63d351924398cad8b571e145ab28d302ea6dc281fb5807adc2940366434e9e76aae8790f5bb63008ce220c817c825f0881f81ccefe7da933da333076748160684492dca5d6a322e460ded330a44f7635976fcff7b49618f76861898250e811969279e53729b40fc09df8406517d6a4a"
            },
            body: JSON.stringify(payload)
        });
        console.log(`WhatsApp message sent for template: ${payload.templateName}`);
    } catch (error) {
        console.error("Failed to send WhatsApp message:", error);
    }
}
// --- END: ADDED WHATSAPP HELPER FUNCTION ---

// Helper to upload a buffer to MinIO
async function uploadPdfToMinio(buffer: Buffer, type: 'slips' | 'delivery-challans', rmaCode: string): Promise<string> {
    const bucketName = 'smart-care';
    const uniqueFilename = `${rmaCode}.pdf`;
    const objectName = `${type}/${uniqueFilename}`;

    await minioClient.putObject(bucketName, objectName, buffer, buffer.length, { 'Content-Type': 'application/pdf' });

    const fileUrl = `https://storage.ansh.ltd/${bucketName}/${objectName}`;
    return fileUrl;
}

// --- Interfaces and Constants ---
const statusOptions = [
    { value: "in_for_service", label: "In for Service" },
    { value: "gone_for_service", label: "Gone for Service" },
    { value: "in_house_repair", label: "In House Repair" },
    { value: "same_day_replacement", label: "Same Day Replacement" },
    { value: "back_from_service", label: "Back from Service" },
    { value: "rejected_for_service", label: "Rejected for Service" },
    { value: "closed", label: "Closed" },
];


async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer')) {
        return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator or employee." }, { status: 403 }) };
    }
    if (!decodedToken.firmId || !decodedToken.id) {
        return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing from your profile." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}

export async function PUT(request: NextRequest, context: { params: { id: string, statusUpdateId: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id: serviceId, statusUpdateId } = context.params;
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    if (!statusUpdateId || !ObjectId.isValid(statusUpdateId)) {
        return NextResponse.json({ error: "Invalid or missing Status Update ID." }, { status: 400 });
    }

    try {
        const body = await request.json();
        const { details } = body;

        if (!details || typeof details !== 'object') {
            return NextResponse.json({ error: "Update details are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection('serviceRequests');

        // --- CHANGE: Fetch the request first to get its data for PDF generation ---
        const existingRequest = await serviceRequestCollection.findOne({
            _id: new ObjectId(serviceId),
            firmId: new ObjectId(firmId as string),
        });

        if (!existingRequest) {
            return NextResponse.json({ error: "Service request not found or you do not have permission to edit it." }, { status: 404 });
        }

        const statusUpdate = existingRequest.statusUpdates.find((su: any) => su._id.toString() === statusUpdateId);

        if (!statusUpdate) {
            return NextResponse.json({ error: "Status update not found within the service request." }, { status: 404 });
        }

        const updateOperation: any = {
            $set: {
                "statusUpdates.$.details": details,
                "statusUpdates.$.editedAt": new Date(),
                "statusUpdates.$.editedByUserId": new ObjectId(userId as string),
            }
        };

        // --- CHANGE: Regenerate Challan if a terminal status is being edited ---
        const terminalStatuses = ["closed", "same_day_replacement", "rejected_for_service"];
        if (terminalStatuses.includes(statusUpdate.status)) {
            const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId as string) });
            const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

            if (firmDetails && contactDetails) {
                const doc = new jsPDF();
                const pageWidth = doc.internal.pageSize.getWidth();
                const pageHeight = doc.internal.pageSize.getHeight();
                const statusInfo = statusOptions.find(s => s.value === statusUpdate.status);
                let currentY = 20;

                doc.setFontSize(20);
                doc.setFont('helvetica', 'bold');
                doc.text(firmDetails.name, pageWidth / 2, currentY, { align: 'center' });
                currentY += 8;

                doc.setFontSize(10);
                doc.setFont('helvetica', 'normal');
                const addressLines = doc.splitTextToSize(firmDetails.address, pageWidth - 40);
                doc.text(addressLines, pageWidth / 2, currentY, { align: 'center' });
                currentY += (addressLines.length * 5);

                doc.text(`Email: ${firmDetails.email} | Phone: ${firmDetails.phone}`, pageWidth / 2, currentY, { align: 'center' });
                currentY += 5;
                doc.setLineWidth(0.5);
                doc.line(14, currentY, pageWidth - 14, currentY);
                currentY += 10;

                doc.setFontSize(16);
                doc.setFont('helvetica', 'bold');
                doc.text("Delivery Challan", pageWidth / 2, currentY, { align: 'center' });
                currentY += 10;

                doc.setFontSize(10);
                doc.setFont('helvetica', 'normal');
                doc.text(`RMA Code: ${existingRequest.rmaCode}`, 14, currentY);
                doc.text(`Date: ${new Date().toLocaleString()}`, pageWidth - 14, currentY, { align: 'right' });
                currentY += 5;

                autoTable(doc, {
                    startY: currentY,
                    head: [['Customer Details', 'Product Details']],
                    body: [[
                        `Name: ${contactDetails.name}\nPhone: ${contactDetails.phone}\nAddress: ${contactDetails.address}`,
                        existingRequest.servicedProducts.map((p: any) =>
                            `${p.productName} - ${p.model}\nSN: ${p.items.map((i: any) => i.serialNumber).join(', ')}`
                        ).join('\n\n')
                    ]],
                    theme: 'grid',
                    headStyles: { fillColor: [85, 85, 85], textColor: [255, 255, 255] },
                    styles: { lineColor: [0, 0, 0], lineWidth: 0.2 }
                });

                let finalY = (doc as any).lastAutoTable.finalY + 15;

                doc.setFontSize(14);
                doc.setFont('helvetica', 'bold');
                doc.text(`Final Status: ${statusInfo?.label || statusUpdate.status}`, 14, finalY);
                finalY += 10;

                const createDynamicRows = (details: Record<string, any>) => {
                    const ignoredKeys = ['from', 'to', 'notes'];
                    let total = 0;
                    const rows = Object.entries(details)
                        .filter(([key]) => !ignoredKeys.includes(key))
                        .map(([key, value]) => {
                            const formattedKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
                            if (key === 'partsAndServices' && Array.isArray(value)) {
                                const partsText = value.map(p => `${p.name}: Rs. ${p.cost}`).join('\n');
                                return ['Parts / Services', partsText];
                            }
                            if (key === 'replacements' && Array.isArray(value)) {
                                const replacementText = value.map(r => `Old: ${r.oldSerial} -> New: ${r.newSerial}`).join('\n');
                                return ['Replacements', replacementText];
                            }
                            if (key === 'totalAmount') {
                                total = Number(value);
                                return null;
                            }
                            return [formattedKey, String(value)];
                        }).filter(Boolean) as (string | number)[][];

                    if (total > 0) {
                        rows.push(['Total Amount', `Rs. ${total.toFixed(2)}`]);
                    }
                    return rows;
                };

                const tableBody = createDynamicRows(details); // Use the new details from the request body

                if (tableBody.length > 0) {
                    autoTable(doc, {
                        startY: finalY,
                        head: [['Description', 'Details']],
                        body: tableBody,
                        theme: 'grid',
                        headStyles: { fillColor: [85, 85, 85], textColor: [255, 255, 255] },
                        styles: { lineColor: [0, 0, 0], lineWidth: 0.2 }
                    });
                    finalY = (doc as any).lastAutoTable.finalY + 20;
                } else {
                    finalY += 10;
                }

                doc.setFontSize(10);
                doc.text("Received the above mentioned product(s) in good condition.", 14, finalY);
                doc.text("Customer Signature:", 14, finalY + 20);
                doc.line(50, finalY + 20, pageWidth - 14, finalY + 20);

                doc.setFontSize(8);
                doc.setTextColor(150); // Set text to gray
                doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });

                const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
                const newFinalChallanUrl = await uploadPdfToMinio(pdfBuffer, 'delivery-challans', existingRequest.rmaCode);

                // Add the new URL to the main document update, not just the status update
                await serviceRequestCollection.updateOne(
                    { _id: new ObjectId(serviceId) },
                    { $set: { finalChallanUrl: newFinalChallanUrl } }
                );

                // --- START: ADDED WHATSAPP NOTIFICATION FOR UPDATED DELIVERY CHALLAN ---
                if (contactDetails.phone) {
                    const deliveryUpdatePayload = {
                        templateName: "service_request_info_update_delivery",
                        language: "en",
                        phoneNumber: contactDetails.phone,
                        customer_name: contactDetails.name,
                        components: [
                            {
                                "type": "header",
                                "parameters": [{
                                    "type": "document",
                                    "document": { "link": newFinalChallanUrl }
                                }]
                            },
                            {
                                "type": "body",
                                "parameters": [
                                    { "type": "text", "text": contactDetails.name },
                                    { "type": "text", "text": existingRequest.rmaCode }
                                ]
                            }
                        ]
                    };
                    await sendWhatsAppMessage(deliveryUpdatePayload);
                }
                // --- END: ADDED WHATSAPP NOTIFICATION FOR UPDATED DELIVERY CHALLAN ---
            }
        }

        const updateResult = await serviceRequestCollection.updateOne(
            {
                _id: new ObjectId(serviceId),
                "statusUpdates._id": new ObjectId(statusUpdateId)
            },
            updateOperation
        );

        if (updateResult.matchedCount === 0) {
            return NextResponse.json({ error: "Service request or status update not found." }, { status: 404 });
        }

        return NextResponse.json({ message: "Status update edited successfully." });

    } catch (err) {
        console.error("Failed to edit status update:", err);
        if (err instanceof Error && err.name === 'BSONError') {
            return NextResponse.json({ error: "An invalid ID format was encountered during the update." }, { status: 400 });
        }
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}