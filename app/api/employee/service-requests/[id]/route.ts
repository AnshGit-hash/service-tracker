import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import jsPDF from "jspdf";
import autoTable from 'jspdf-autotable';
import * as Minio from "minio";
import { createCanvas } from 'canvas';
import JsBarcode from 'jsbarcode';


// --- MinIO Client Setup ---
const minioClient = new Minio.Client({
    endPoint: '127.0.0.1',
    port: 9000,
    useSSL: false,
    accessKey: 'smartcare',
    secretKey: 'Dksgkp@#135@#'
});

// --- START: WHATSAPP HELPER FUNCTION ---
async function sendWhatsAppMessage(payload: any) {
    try {

        let phoneNumber = String(payload.phoneNumber).replace(/\D/g, '');
        // If it's a 10-digit number, prepend '91'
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
        // Do not block the main process if WhatsApp message fails
    }
}
// --- END: WHATSAPP HELPER FUNCTION ---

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
interface ServicedItemFromClient {
    serialNumber: string;
    problemDescription: string;
    purchaseDate: string;
    inWarranty: boolean;
    serviceCharge: number;
}

interface ServicedProductFromClient {
    productId: string;
    productName: string;
    model: string;
    companyId: string;
    companyName: string;
    quantity: number;
    items: ServicedItemFromClient[];
    baseServiceCharge: number; // For accurate charge calculation
}

const statusOptions = [
    { value: "in_for_service", label: "In for Service" },
    { value: "gone_for_service", label: "Gone for Service" },
    { value: "in_house_repair", label: "In House Repair" },
    { value: "same_day_replacement", label: "Same Day Replacement" },
    { value: "back_from_service", label: "Back from Service" },
    { value: "rejected_for_service", label: "Rejected for Service" },
    { value: "closed", label: "Closed" },
];

// --- Authentication ---
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) { return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) }; }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer')) { return { decodedToken: null, error: NextResponse.json({ error: "Access denied." }, { status: 403 }) }; }
    if (!decodedToken.firmId || !decodedToken.id) { return { decodedToken: null, error: NextResponse.json({ error: "User or firm information is missing." }, { status: 403 }) }; }
    return { decodedToken, error: null };
}

// --- Route Handlers ---
export async function GET(request: NextRequest, context: { params: { id: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id } = context.params;
    const firmId = decodedToken.firmId;

    try {
        const { db } = await connectToDatabase();
        const result = await db.collection('serviceRequests').findOne(
            { _id: new ObjectId(id), firmId: new ObjectId(firmId as string) }
        );

        if (!result) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }
        return NextResponse.json(result);

    } catch (err) {
        console.error("Failed to fetch service request:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}

export async function PUT(request: NextRequest, context: { params: { id: string } }) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const { id } = context.params;
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    try {
        const body = await request.json();
        const { db } = await connectToDatabase();
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId as string) });
        const updaterName = userDetails ? userDetails.name : 'N/A';
        const serviceRequestCollection = db.collection('serviceRequests');

        const existingRequest = await serviceRequestCollection.findOne({
            _id: new ObjectId(id as string),
            firmId: new ObjectId(firmId as string)
        });

        if (!existingRequest) {
            return NextResponse.json({ error: "Service request not found or access denied." }, { status: 404 });
        }

        const updateOperation: any = { $set: {} };
        let newLogEntry: any = null;

        if (body.status) { // This block handles STATUS updates
            updateOperation.$set.status = body.status;
            const statusUpdateDetails = { ...body.details, from: existingRequest.status, to: body.status };
            newLogEntry = {
                _id: new ObjectId(),
                status: body.status,
                updatedAt: new Date(),
                updatedByUserId: new ObjectId(userId as string),
                details: statusUpdateDetails,
            };

            const terminalStatuses = ["closed", "same_day_replacement", "rejected_for_service"];

            // Fetch contact details for sending WhatsApp messages
            const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

            if (terminalStatuses.includes(body.status)) {
                const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId as string) });

                if (firmDetails && contactDetails) {
                    const doc = new jsPDF();
                    const pageWidth = doc.internal.pageSize.getWidth();
                    const statusInfo = statusOptions.find(s => s.value === body.status);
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
                    doc.text(`Final Status: ${statusInfo?.label || body.status}`, 14, finalY);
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

                    const tableBody = createDynamicRows(body.details);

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

                    // Signature for the user issuing the challan
                    doc.text(`Issued By: ${updaterName}`, 14, finalY + 20);
                    doc.line(14, finalY + 21, 80, finalY + 21);

                    // Signature for the customer
                    doc.text("Customer Signature", pageWidth - 14, finalY + 20, { align: 'right' });
                    doc.line(pageWidth - 80, finalY + 21, pageWidth - 14, finalY + 21);

                    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
                    const finalChallanUrl = await uploadPdfToMinio(pdfBuffer, 'delivery-challans', existingRequest.rmaCode);
                    updateOperation.$set.finalChallanUrl = finalChallanUrl;

                    // --- START: SEND DELIVERY WHATSAPP MESSAGE ---
                    if (contactDetails && contactDetails.phone) {
                        const deliveryPayload = {
                            templateName: "delivery",
                            language: "en",
                            phoneNumber: contactDetails.phone,
                            customer_name: contactDetails.name,
                            components: [
                                {
                                    "type": "header",
                                    "parameters": [
                                        {
                                            "type": "document",
                                            "document": {
                                                "link": finalChallanUrl
                                            }
                                        }
                                    ]
                                },
                                {
                                    "type": "body",
                                    "parameters": [
                                        {
                                            "type": "text",
                                            "text": contactDetails.name
                                        },
                                        {
                                            "type": "text",
                                            "text": existingRequest.rmaCode
                                        }
                                    ]
                                }
                            ]
                        };
                        await sendWhatsAppMessage(deliveryPayload);
                    }
                    // --- END: SEND DELIVERY WHATSAPP MESSAGE ---
                }
            } else {
                // --- START: SEND GENERIC UPDATE WHATSAPP MESSAGE ---
                if (contactDetails && contactDetails.phone) {
                    const statusInfo = statusOptions.find(s => s.value === body.status);
                    const statusLabel = statusInfo ? statusInfo.label : body.status; // Fallback to value if label not found

                    const updatePayload = {
                        templateName: "service_request_update",
                        language: "en",
                        phoneNumber: contactDetails.phone,
                        customer_name: contactDetails.name,
                        components: [
                            {
                                "type": "body",
                                "parameters": [
                                    {
                                        "type": "text",
                                        "text": contactDetails.name
                                    },
                                    {
                                        "type": "text",
                                        "text": existingRequest.rmaCode
                                    },
                                    {
                                        "type": "text",
                                        "text": statusLabel
                                    }
                                ]
                            }
                        ]
                    };
                    await sendWhatsAppMessage(updatePayload);
                }
                // --- END: SEND GENERIC UPDATE WHATSAPP MESSAGE ---
            }
        } else { // This block handles INFORMATION updates (from EditServiceRequestModal)
            const { contactId, servicedProducts, billReferenceNo, overallServiceCharge } = body;
            const changes: Record<string, any> = {};

            if (existingRequest.billReferenceNo !== billReferenceNo) {
                changes.billReferenceNo = { name: "Bill Reference No.", from: existingRequest.billReferenceNo, to: billReferenceNo };
            }
            if (existingRequest.overallServiceCharge !== overallServiceCharge) {
                changes.overallServiceCharge = { name: "Overall Service Charge", from: existingRequest.overallServiceCharge, to: overallServiceCharge };
            }
            if (JSON.stringify(existingRequest.servicedProducts) !== JSON.stringify(servicedProducts)) {
                changes.servicedProducts = { name: "Serviced Products", changes: ["Product list or item details were updated."] };
            }

            if (Object.keys(changes).length > 0) {
                newLogEntry = {
                    _id: new ObjectId(),
                    status: "informationUpdated",
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(userId as string),
                    details: { changes },
                };

                // --- CHANGE: Regenerate RMA Slip on information update ---
                const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId as string) });
                const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId) });

                if (firmDetails && contactDetails) {
                    const creatorDetails = await db.collection('users').findOne({ _id: existingRequest.createdByUserId });
                    const creatorName = creatorDetails ? creatorDetails.name : 'N/A';
                    const doc = new jsPDF();
                    const pageWidth = doc.internal.pageSize.getWidth();
                    let totalItemCharge = 0;
                    const overallChargeValue = Number(overallServiceCharge) || 0;

                    doc.setFontSize(10);
                    doc.setFont('helvetica', 'bold');
                    doc.text("Please return to:", 14, 15);
                    doc.setFont('helvetica', 'normal');
                    doc.text(firmDetails.name, 14, 20);
                    doc.text(firmDetails.address, 14, 25);
                    doc.text(`Email: ${firmDetails.email}`, 14, 30);
                    doc.text(`Phone: ${firmDetails.phone}`, 14, 35);

                    const canvas = createCanvas(200, 200);
                    JsBarcode(canvas, existingRequest.rmaCode, { height: 40, displayValue: false });
                    const barcodeDataUrl = canvas.toDataURL('image/png');

                    doc.addImage(barcodeDataUrl, 'PNG', pageWidth - 64, 15, 50, 20);
                    doc.setFontSize(10);
                    doc.text(`RMA#: ${existingRequest.rmaCode}`, pageWidth - 14, 40, { align: 'right' });
                    doc.text(`Date: ${new Date(existingRequest.createdAt).toLocaleDateString()}`, pageWidth - 14, 45, { align: 'right' });
                    doc.setFontSize(18);
                    doc.setFont('helvetica', 'bold');
                    doc.text("Return Material Authorization Form", pageWidth / 2, 60, { align: 'center' });

                    autoTable(doc, {
                        body: [
                            ['Name', contactDetails.name || 'N/A'],
                            ['Address', contactDetails.address || 'N/A'],
                            ['Phone Number', contactDetails.phone || 'N/A'],
                            ['Email Address', contactDetails.email || 'N/A']
                        ],
                        startY: 68, theme: 'grid', styles: { fontSize: 9, cellPadding: 2, lineColor: [41, 41, 41], lineWidth: 0.2, },
                    });

                    const productsY = (doc as any).lastAutoTable.finalY + 10;

                    const tableBody = servicedProducts.flatMap((p: ServicedProductFromClient) =>
                        p.items.map((item: ServicedItemFromClient) => {
                            const charge = item.serviceCharge || 0;
                            totalItemCharge += charge;
                            return [p.productName, p.model, item.serialNumber || 'N/A', item.problemDescription || 'N/A', item.inWarranty ? 'Yes' : 'No', charge > 0 ? `Rs. ${charge.toFixed(2)}` : 'Rs. 0'];
                        })
                    );

                    const grandTotal = totalItemCharge + overallChargeValue;
                    const footer = [];
                    if (totalItemCharge > 0) footer.push([{ content: 'Total Item Charges:', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }, { content: `Rs. ${totalItemCharge.toFixed(2)}`, styles: { halign: 'right' as const } }]);
                    if (overallChargeValue > 0) footer.push([{ content: 'Additional Service Charge:', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }, { content: `Rs. ${overallChargeValue.toFixed(2)}`, styles: { halign: 'right' as const } }]);
                    if (grandTotal > 0) footer.push([{ content: 'Grand Total:', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }, { content: `Rs. ${grandTotal.toFixed(2)}`, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }]);

                    autoTable(doc, {
                        head: [['Product', 'Model', 'Serial No.', 'Problem', 'Warranty', 'Charge']],
                        body: tableBody, foot: footer, startY: productsY, theme: 'grid',
                        headStyles: { fillColor: [85, 85, 85], textColor: [255, 255, 255], fontStyle: 'bold' as const },
                        footStyles: { fillColor: [230, 230, 230], textColor: [0, 0, 0] },
                        styles: { fontSize: 8, cellPadding: 2, valign: 'middle', lineColor: [41, 41, 41], lineWidth: 0.2 },
                    });

                    let finalY = (doc as any).lastAutoTable.finalY + 10;
                    if (grandTotal > 0) {
                        doc.setFontSize(8);
                        doc.setFont('helvetica', 'italic');
                        doc.text("* This is just an estimate. Final service charge will be calculated based on the items used for the service.", 14, finalY);
                    }

                    doc.setFontSize(10);
                    doc.setFont('helvetica', 'normal');
                    // Signature for the firm's representative
                    doc.text(`Generated By: ${creatorName}`, 14, finalY + 15);
                    doc.line(14, finalY + 16, 80, finalY + 16);
                    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
                    const newRmaSlipUrl = await uploadPdfToMinio(pdfBuffer, 'slips', existingRequest.rmaCode);
                    updateOperation.$set.rmaSlipUrl = newRmaSlipUrl;

                    // --- START: ADDED WHATSAPP NOTIFICATION FOR UPDATED RMA SLIP ---
                    if (contactDetails.phone) {
                        const rmaUpdatePayload = {
                            templateName: "service_request_info_update_rma",
                            language: "en",
                            phoneNumber: contactDetails.phone,
                            customer_name: contactDetails.name,
                            components: [
                                {
                                    "type": "header",
                                    "parameters": [{
                                        "type": "document",
                                        "document": { "link": newRmaSlipUrl }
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
                        await sendWhatsAppMessage(rmaUpdatePayload);
                    }
                    // --- END: ADDED WHATSAPP NOTIFICATION FOR UPDATED RMA SLIP ---
                }
                // --- End of RMA Slip Regeneration ---
            }

            updateOperation.$set = {
                ...updateOperation.$set,
                contactId: new ObjectId(contactId),
                billReferenceNo,
                overallServiceCharge: Number(overallServiceCharge) || 0,
                servicedProducts: servicedProducts.map((p: ServicedProductFromClient) => ({
                    productId: new ObjectId(p.productId),
                    productName: p.productName,
                    model: p.model,
                    companyId: new ObjectId(p.companyId),
                    companyName: p.companyName,
                    quantity: p.quantity,
                    items: p.items.map((item: ServicedItemFromClient) => ({
                        serialNumber: item.serialNumber,
                        problemDescription: item.problemDescription,
                        purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null,
                        inWarranty: item.inWarranty,
                        serviceCharge: item.serviceCharge || 0,
                    })),
                })),
            };
        }

        if (newLogEntry) {
            updateOperation.$push = { statusUpdates: newLogEntry };
        }

        if (Object.keys(updateOperation.$set).length > 0 || newLogEntry) {
            updateOperation.$set.updatedAt = new Date();
            await serviceRequestCollection.updateOne({ _id: new ObjectId(id as string) }, updateOperation);
        }

        if (body.status && body.details && Object.keys(body.details).length > 0 && existingRequest.servicedProducts.length > 0) {
            const firstProductId = existingRequest.servicedProducts[0].productId;
            const product = await db.collection('products').findOne({ _id: firstProductId });
            if (product && product.companyId) {
                const companyUpdate: any = {};
                for (const [key, value] of Object.entries(body.details)) {
                    if (typeof value === 'string' && value.trim() !== '') {
                        const fieldPath = `commonStatusDetails.${body.status}.${key}`;
                        companyUpdate[fieldPath] = value;
                    }
                }
                if (Object.keys(companyUpdate).length > 0) {
                    await db.collection('companies').updateOne({ _id: product.companyId }, { $set: companyUpdate });
                }
            }
        }

        return NextResponse.json({ message: "Update successful" });

    } catch (err) {
        console.error("Failed to update service request:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
}