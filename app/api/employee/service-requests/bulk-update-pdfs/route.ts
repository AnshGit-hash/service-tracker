// /api/employee/service-requests/bulk-update-pdfs/route.ts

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

async function uploadPdfToMinio(buffer: Buffer, type: 'slips' | 'delivery-challans', rmaCode: string): Promise<string> {
    const bucketName = 'smart-care';
    const uniqueFilename = `${rmaCode}.pdf`;
    const objectName = `${type}/${uniqueFilename}`;
    await minioClient.putObject(bucketName, objectName, buffer, buffer.length, { 'Content-Type': 'application/pdf' });
    return `https://storage.ansh.ltd/${bucketName}/${objectName}`;
}

// --- FIX: Added the missing statusOptions constant ---
const statusOptions = [
    { value: "in_for_service", label: "In for Service" },
    { value: "gone_for_service", label: "Gone for Service" },
    { value: "in_house_repair", label: "In House Repair" },
    { value: "same_day_replacement", label: "Same Day Replacement" },
    { value: "back_from_service", label: "Back from Service" },
    { value: "rejected_for_service", label: "Rejected for Service" },
    { value: "closed", label: "Closed" },
];

// --- Reusable PDF Generation Helpers ---

// /api/employee/service-requests/bulk-update-pdfs/route.ts

async function generateAndUploadRmaSlip(
    db: any,
    firmDetails: any,
    contactDetails: any,
    serviceRequest: any
): Promise<string> {
    // Fetch the original creator's name
    const creatorDetails = await db.collection('users').findOne({ _id: new ObjectId(serviceRequest.createdByUserId) });
    const creatorName = creatorDetails ? creatorDetails.name : 'N/A';

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    let totalItemCharge = 0;
    const overallChargeValue = Number(serviceRequest.overallServiceCharge) || 0;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text("Please return to:", 14, 15);
    doc.setFont('helvetica', 'normal');
    doc.text(firmDetails.name, 14, 20);
    doc.text(firmDetails.address, 14, 25);
    doc.text(`Email: ${firmDetails.email}`, 14, 30);
    doc.text(`Phone: ${firmDetails.phone}`, 14, 35);

    const canvas = createCanvas(200, 200);
    JsBarcode(canvas, serviceRequest.rmaCode, { height: 40, displayValue: false });
    const barcodeDataUrl = canvas.toDataURL('image/png');

    doc.addImage(barcodeDataUrl, 'PNG', pageWidth - 64, 15, 50, 20);
    doc.setFontSize(10);
    doc.text(`RMA#: ${serviceRequest.rmaCode}`, pageWidth - 14, 40, { align: 'right' });
    doc.text(`Date: ${new Date(serviceRequest.createdAt).toLocaleDateString()}`, pageWidth - 14, 45, { align: 'right' });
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
    const tableBody = serviceRequest.servicedProducts.flatMap((p: any) =>
        p.items.map((item: any) => {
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
        finalY += 5;
    }

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');

    // Signature for the firm's representative
    doc.text(`Generated By: ${creatorName}`, 14, finalY + 15);
    doc.line(14, finalY + 16, 80, finalY + 16);
    doc.text("Authorized Signature", 14, finalY + 20);

    // Signature for the customer
    doc.text("Customer Signature", pageWidth - 14, finalY + 15, { align: 'right' });
    doc.line(pageWidth - 80, finalY + 16, pageWidth - 14, finalY + 16);

    doc.setFontSize(8);
    doc.setTextColor(150); // Set text to gray
    doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    return await uploadPdfToMinio(pdfBuffer, 'slips', serviceRequest.rmaCode);
}

async function generateAndUploadDeliveryChallan(
    db: any,
    firmDetails: any,
    contactDetails: any,
    serviceRequest: any
): Promise<string | null> {
    const lastUpdate = serviceRequest.statusUpdates.find((upd: any) => upd.status === serviceRequest.status);
    if (!lastUpdate) return null;

    // Fetch the name of the user who issued the challan
    const updaterDetails = await db.collection('users').findOne({ _id: new ObjectId(lastUpdate.updatedByUserId) });
    const updaterName = updaterDetails ? updaterDetails.name : 'N/A';

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const statusInfo = statusOptions.find(s => s.value === serviceRequest.status);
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
    doc.text(`RMA Code: ${serviceRequest.rmaCode}`, 14, currentY);
    doc.text(`Date: ${new Date().toLocaleString()}`, pageWidth - 14, currentY, { align: 'right' });
    currentY += 5;

    autoTable(doc, {
        startY: currentY,
        head: [['Customer Details', 'Product Details']],
        body: [[
            `Name: ${contactDetails.name}\nPhone: ${contactDetails.phone}\nAddress: ${contactDetails.address}`,
            serviceRequest.servicedProducts.map((p: any) =>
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
    doc.text(`Final Status: ${statusInfo?.label || serviceRequest.status}`, 14, finalY);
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

    const tableBody = createDynamicRows(lastUpdate.details);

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
    return await uploadPdfToMinio(pdfBuffer, 'delivery-challans', serviceRequest.rmaCode);
}


async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) { return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) }; }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || (decodedToken.role !== 'distributor' && decodedToken.role !== 'employee' && decodedToken.role !== 'dealer')) { return { decodedToken: null, error: NextResponse.json({ error: "Access denied." }, { status: 403 }) }; }
    if (!decodedToken.firmId) { return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing." }, { status: 403 }) }; }
    return { decodedToken, error: null };
}

export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;
    const { contactId, currentServiceId } = await request.json();

    if (!contactId || !currentServiceId) {
        return NextResponse.json({ error: "Contact ID and current Service ID are required." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();
        const serviceRequestCollection = db.collection('serviceRequests');

        const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId as string) });
        const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId) });

        if (!firmDetails || !contactDetails) {
            return NextResponse.json({ error: "Could not find firm or contact details." }, { status: 404 });
        }

        const otherRequests = await serviceRequestCollection.find({
            contactId: new ObjectId(contactId),
            _id: { $ne: new ObjectId(currentServiceId) }
        }).toArray();

        const updatePromises = otherRequests.map(async (req) => {
            const updatePayload: { rmaSlipUrl: string; finalChallanUrl?: string } = {
                rmaSlipUrl: await generateAndUploadRmaSlip(db, firmDetails, contactDetails, req)
            };

            const terminalStatuses = ["closed", "rejected_for_service", "same_day_replacement"];
            if (terminalStatuses.includes(req.status)) {
                const newChallanUrl = await generateAndUploadDeliveryChallan(db, firmDetails, contactDetails, req);
                if (newChallanUrl) {
                    updatePayload.finalChallanUrl = newChallanUrl;
                }
            }

            return serviceRequestCollection.updateOne(
                { _id: req._id },
                { $set: updatePayload }
            );
        });

        await Promise.all(updatePromises);

        return NextResponse.json({ message: `Successfully updated PDFs for ${otherRequests.length} other service requests.` });

    } catch (err) {
        console.error("Failed to bulk update PDFs:", err);
        return NextResponse.json({ error: "An internal server error occurred during bulk PDF update." }, { status: 500 });
    }
}
