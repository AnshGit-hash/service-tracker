import { WARRANTY_REASON_LABELS } from "@/lib/utils/on-site-warranty";
import jsPDF from "jspdf";
import autoTable from 'jspdf-autotable';
import JsBarcode from 'jsbarcode';
import { createCanvas } from 'canvas';
import * as Minio from "minio";
import crypto from "crypto";
import { recordStoredFile } from "@/lib/entitlements/limits";
import { ObjectId } from "mongodb";
import { ServiceRequest } from "@/lib/models/serviceRequest.model";
import { Transaction } from "@/lib/models/transaction.model";
import { DirectStockBill } from "@/lib/models/directStockBill.model";

const MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY;
const MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY;

if (!MINIO_ACCESS_KEY) {
    throw new Error('Please define the MINIO_ACCESS_KEY environment variable inside .env.local');
}

if (!MINIO_SECRET_KEY) {
    throw new Error('Please define the MINIO_SECRET_KEY environment variable inside .env.local');
}

const minioClient = new Minio.Client({
    endPoint: process.env.MINIO_ENDPOINT || '127.0.0.1',
    port: parseInt(process.env.MINIO_PORT || '9000', 10),
    useSSL: process.env.MINIO_USE_SSL === 'false',
    accessKey: MINIO_ACCESS_KEY,
    secretKey: MINIO_SECRET_KEY
});

const BUCKET_NAME = 'smart-care';
const MINIO_PUBLIC_URL = process.env.MINIO_PUBLIC_URL || `https://storage.smarttcare.com`;

type PdfFolder = 'slips' | 'delivery-challans' | 'transport-challans' | 'receipts' | 'fsr' | 'direct-stock-bills';

/** Keeps a document reference usable inside an object name: letters, digits, dot, dash and underscore only. */
function safeObjectPart(value: string): string {
    return String(value).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'document';
}

/**
 * Stores a PDF and returns its public link (WhatsApp has to fetch it by URL, so the object stays anonymously readable).
 * The object name is `<folder>/<firmId>/<reference>-<random>.pdf`:
 *  - the firm id keeps firms apart, so two firms with the same ticket / bill number no longer overwrite each other;
 *  - 128 random bits make the link unguessable, so documents can't be enumerated from sequential RMA codes,
 *    ticket numbers or bill numbers the way the old `<folder>/<reference>.pdf` names could.
 * Every upload gets a fresh name, so regenerating a document yields a new link and never replaces an old one in place.
 * The bytes count against the firm's storage, but a generated document is never refused at the limit: a firm must always
 * be able to produce its paperwork. Only user uploads (`/api/upload`) are refused.
 */
async function uploadPdfToMinio(buffer: Buffer, type: PdfFolder, fileName: string, firmId: unknown): Promise<string> {
    const scope = firmId ? safeObjectPart(String(firmId)) : 'unscoped';
    const token = crypto.randomBytes(16).toString('hex');
    const objectName = `${type}/${scope}/${safeObjectPart(fileName)}-${token}.pdf`;
    await minioClient.putObject(BUCKET_NAME, objectName, buffer, buffer.length, { 'Content-Type': 'application/pdf' });
    if (firmId) await recordStoredFile(String(firmId), objectName, buffer.length, type);
    return `${MINIO_PUBLIC_URL}/${BUCKET_NAME}/${objectName}`;
}

/** Removes a PDF this app stored, given the link saved on the record. Links that aren't ours are ignored. */
export async function deletePdfByUrl(url: string | null | undefined): Promise<void> {
    const prefix = `${MINIO_PUBLIC_URL}/${BUCKET_NAME}/`;
    if (!url || !url.startsWith(prefix)) return;
    const objectName = url.slice(prefix.length);
    try {
        await minioClient.removeObject(BUCKET_NAME, objectName);
    } catch (error) {
        console.error(`Failed to delete file ${objectName} from MinIO:`, error);
    }
}

export const generateTransportChallan = async (firmDetails: any, serviceCenterDetails: any, challanData: any, creatorName: string) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    let currentY = 20;
    const leftMargin = 14;
    const contentWidth = pageWidth - 28;

    // --- PAGE 1: CHALLAN DETAILS (Standard A4 Portrait) ---

    // Header: Sender (Your Firm) — left aligned
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text(firmDetails.name || "", leftMargin, currentY, { align: 'left' });
    currentY += 7;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    const addressLines = doc.splitTextToSize(firmDetails.address || "", contentWidth);
    doc.text(addressLines, leftMargin, currentY, { align: 'left' });
    currentY += (addressLines.length * 5);
    doc.text(`Phone: ${firmDetails.phone || ""} | Email: ${firmDetails.email || ""}`, leftMargin, currentY, { align: 'left' });
    
    currentY += 10;
    doc.setLineWidth(0.5);
    doc.line(leftMargin, currentY, pageWidth - leftMargin, currentY);
    currentY += 10;

    // Title
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text("TRANSPORT CHALLAN / REPAIR ORDER", pageWidth / 2, currentY, { align: 'center' });
    currentY += 15;

    // Challan Info & Receiver
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(`Challan No: ${challanData.challanNumber}`, leftMargin, currentY);
    doc.text(`Date: ${new Date(challanData.createdAt).toLocaleDateString()}`, pageWidth - leftMargin, currentY, { align: 'right' });
    
    currentY += 10;
    doc.text("To (Service Center / Receiver):", leftMargin, currentY);
    currentY += 5;
    doc.setFont('helvetica', 'normal');
    doc.text(serviceCenterDetails.name, leftMargin, currentY);
    currentY += 5;
    if(serviceCenterDetails.address) {
        const scAddress = doc.splitTextToSize(serviceCenterDetails.address, 100);
        doc.text(scAddress, leftMargin, currentY);
        currentY += (scAddress.length * 5);
    }
    doc.text(`Phone: ${serviceCenterDetails.phone}`, leftMargin, currentY);

    if (challanData.weight) {
        doc.setFont('helvetica', 'bold');
        doc.text(`Weight: ${challanData.weight}`, pageWidth - leftMargin, currentY, { align: 'right' });
        doc.setFont('helvetica', 'normal');
    }

    currentY += 10;

    // Items Table — serial stays single-line; problem wraps in a narrower column
    const tableBody = challanData.items.map((item: any, index: number) => [
        index + 1,
        `${item.productName}\nModel: ${item.modelNo}\n(Cust: ${item.customerName || 'N/A'})`,
        String(item.serialNumber || ""),
        item.problemDescription || 'N/A'
    ]);

    autoTable(doc, {
        startY: currentY,
        head: [['#', 'Product Details', 'Serial Number', 'Problem Description']],
        body: tableBody,
        theme: 'grid',
        headStyles: { fillColor: [60, 60, 60], textColor: [255, 255, 255] },
        styles: { fontSize: 9, cellPadding: { top: 2, bottom: 2, left: 3, right: 3 }, valign: 'middle', lineColor: [200, 200, 200], overflow: 'linebreak' },
        columnStyles: {
            0: { cellWidth: 10, halign: 'center' },
            1: { cellWidth: 58 },
            // Wider serial column; keep on one line (no wrap)
            2: { cellWidth: 68, overflow: 'ellipsize', fontStyle: 'bold', fontSize: 8 },
            // Narrower problem column; wrap text onto next lines
            3: { cellWidth: 46, overflow: 'linebreak' },
        }
    });

    // Whatever follows the table stays above the footer line; if it doesn't fit, it moves to a new page.
    const pageHeight = doc.internal.pageSize.getHeight();
    const bottomLimit = pageHeight - 20;
    const continuationTop = 20;
    const SIGNATURE_BLOCK_HEIGHT = 24; // gap above the line + line + name + captions

    let finalY = (doc as any).lastAutoTable.finalY + 8;

    // Notes
    if (challanData.notes) {
        const noteLines: string[] = doc.splitTextToSize(String(challanData.notes), contentWidth);
        if (finalY + 10 > bottomLimit) {
            doc.addPage();
            finalY = continuationTop;
        }
        doc.setFont('helvetica', 'bold');
        doc.text("Notes / Instructions:", leftMargin, finalY);
        finalY += 5;
        doc.setFont('helvetica', 'normal');
        for (const line of noteLines) {
            if (finalY > bottomLimit) {
                doc.addPage();
                finalY = continuationTop;
            }
            doc.text(line, leftMargin, finalY);
            finalY += 5;
        }
        finalY += 8;
    }

    // Signatures — print generator name as authorized signatory
    if (finalY + SIGNATURE_BLOCK_HEIGHT > bottomLimit) {
        doc.addPage();
        finalY = continuationTop;
    }
    finalY += 14;
    const signatoryName = String(creatorName || challanData.createdByName || "").trim() || "Authorized User";
    doc.setDrawColor(0);
    doc.setLineWidth(0.3);
    doc.line(leftMargin, finalY - 5, 70, finalY - 5);
    doc.line(pageWidth - 70, finalY - 5, pageWidth - leftMargin, finalY - 5);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(signatoryName, leftMargin, finalY + 2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text("Authorized Signatory (Sender)", leftMargin, finalY + 8);
    doc.setFontSize(10);
    doc.text("Receiver's Signature & Stamp", pageWidth - leftMargin, finalY + 8, { align: 'right' });

    // Branding — on every challan page (the table can run to several), not on the label page added below
    const challanPageCount = doc.getNumberOfPages();
    doc.setFontSize(8);
    doc.setTextColor(150);
    for (let page = 1; page <= challanPageCount; page++) {
        doc.setPage(page);
        doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });
    }
    doc.setPage(challanPageCount);

    // ============================================================
    // NEW: Page 2 - Label Box (Dynamically Centered)
    // ============================================================
    doc.addPage();
    const pHeight = doc.internal.pageSize.getHeight();
    const pWidth = doc.internal.pageSize.getWidth();

    const labelWidth = 4.5 * 25.4;
    const labelHeight = 4.125 * 25.4;

    const startBoxX = (pWidth - labelWidth) / 2;
    const startBoxY = (pHeight - labelHeight) / 2;
    const padding = 10;
    const labelContentWidth = labelWidth - (padding * 2);

    // Draw Dashed Cutting Border
    doc.setDrawColor(100);
    doc.setLineWidth(0.5);
    doc.setLineDashPattern([4, 4], 0);
    doc.rect(startBoxX, startBoxY, labelWidth, labelHeight);
    doc.setLineDashPattern([], 0); // Reset
    doc.setTextColor(0);

    const textX = startBoxX + padding;

    // --- DYNAMIC HEIGHT CALCULATION ---
    
    // TO Details
    doc.setFontSize(16);
    const receiverNameLines = doc.splitTextToSize(serviceCenterDetails.name, labelContentWidth);
    doc.setFontSize(12);
    const receiverAddrLines = serviceCenterDetails.address ? doc.splitTextToSize(serviceCenterDetails.address, labelContentWidth) : [];
    
    // FROM Details
    doc.setFontSize(12);
    const senderNameLines = doc.splitTextToSize(firmDetails.name, labelContentWidth);
    doc.setFontSize(10);
    const senderAddrLines = doc.splitTextToSize(firmDetails.address, labelContentWidth);

    // Calculate block heights
    const toLabelHeight = 6;
    const toNameHeight = receiverNameLines.length * 7;
    const toAddrHeight = receiverAddrLines.length > 0 ? (receiverAddrLines.length * 5) + 2 : 0;
    const toPhoneHeight = 6;
    const toWeightHeight = challanData.weight ? 6 : 0;
    const toSectionHeight = toLabelHeight + toNameHeight + toAddrHeight + toPhoneHeight + toWeightHeight;

    const fromLabelHeight = 6;
    const fromNameHeight = senderNameLines.length * 5;
    const fromAddrHeight = (senderAddrLines.length * 4) + 2;
    const fromPhoneHeight = 5;
    const fromSectionHeight = fromLabelHeight + fromNameHeight + fromAddrHeight + fromPhoneHeight;

    const dividerSpacing = 16; // 8 units above and below the line
    const totalContentHeight = toSectionHeight + dividerSpacing + fromSectionHeight;

    // Perfectly center the total block vertically inside the dashed box
    let labelY = startBoxY + ((labelHeight - totalContentHeight) / 2) + 5;

    // --- TO SECTION (Now on top) ---
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100); 
    doc.text("TO (RECEIVER):", textX, labelY);
    
    labelY += 8;
    doc.setTextColor(0); 
    doc.setFontSize(16);
    doc.text(receiverNameLines, textX, labelY);
    labelY += (receiverNameLines.length * 7);
    
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    if (receiverAddrLines.length > 0) {
        doc.text(receiverAddrLines, textX, labelY);
        labelY += (receiverAddrLines.length * 5) + 2;
    }
    
    doc.text(`Phone: ${serviceCenterDetails.phone}`, textX, labelY);
    if (challanData.weight) {
        labelY += 6;
        doc.setFont('helvetica', 'bold');
        doc.text(`Weight: ${challanData.weight}`, textX, labelY);
        doc.setFont('helvetica', 'normal');
    }
    labelY += 4;

    // --- DIVIDER LINE ---
    labelY += 8;
    doc.setDrawColor(200);
    doc.setLineWidth(0.2);
    doc.line(startBoxX, labelY, startBoxX + labelWidth, labelY);
    labelY += 8;

    // --- FROM SECTION (Now on bottom) ---
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100); 
    doc.text("FROM (SENDER):", textX, labelY);
    
    labelY += 6;
    doc.setTextColor(0); 
    doc.setFontSize(12);
    doc.text(senderNameLines, textX, labelY);
    labelY += (senderNameLines.length * 5);
    
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(senderAddrLines, textX, labelY);
    labelY += (senderAddrLines.length * 4) + 2;
    
    doc.text(`Phone: ${firmDetails.phone}`, textX, labelY);

    // --- Footer Ref (Inside Box) ---
    doc.setFontSize(8);
    doc.setTextColor(150);
    // Placed statically at the bottom right of the box
    doc.text(`Challan Ref: ${challanData.challanNumber}`, startBoxX + labelWidth - padding, startBoxY + labelHeight - 5, { align: 'right' });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    // Include Mongo _id so duplicate/legacy challan numbers never overwrite each other's PDFs.
    const challanId = String(challanData._id || "unknown");
    return await uploadPdfToMinio(
        pdfBuffer,
        'transport-challans',
        `${challanData.challanNumber}-${challanId}`,
        firmDetails._id
    );
};

export const generateRmaSlip = async (db: any, firmDetails: any, contactDetails: any, serviceRequest: any, creatorName: string) => {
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
        startY: 68, theme: 'grid', styles: { fontSize: 9, cellPadding: 2, lineColor: [41, 41, 41], lineWidth: 0.2 },
    });

    const productsY = (doc as any).lastAutoTable.finalY + 10;
    const tableBody = serviceRequest.servicedProducts.flatMap((p: any) =>
        p.items.map((item: any) => {
            const charge = item.serviceCharge || 0;
            totalItemCharge += charge;
            return [p.productName, p.modelNo, item.serialNumber || 'N/A', item.problemDescription || 'N/A', item.inWarranty ? 'Yes' : 'No', charge > 0 ? `Rs. ${charge.toFixed(2)}` : 'Rs. 0'];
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
    doc.text(`Generated By: ${creatorName}`, 14, finalY + 15);
    doc.line(14, finalY + 16, 80, finalY + 16);

    doc.text("Customer Signature", pageWidth - 14, finalY + 15, { align: 'right' });
    doc.line(pageWidth - 80, finalY + 16, pageWidth - 14, finalY + 16);

    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    return await uploadPdfToMinio(pdfBuffer, 'slips', serviceRequest.rmaCode, firmDetails._id);
};

/**
 * What the service center wrote when a unit came back (e.g. the parts it changed). Stored on the RMA's
 * back-from-service entry; receives recorded before that only have it on the transport challan line.
 */
async function serviceCenterRemarksFor(db: any, serviceRequest: any, serial: string, backDetails: any): Promise<string> {
    const stored = String(backDetails?.serviceCenterRemarks ?? "").trim();
    if (stored || !backDetails?.challanNumber || !db) return stored;
    try {
        const challan = await db.collection("transportChallans").findOne(
            {
                firmId: serviceRequest.firmId,
                challanNumber: backDetails.challanNumber,
                items: { $elemMatch: { serviceRequestId: serviceRequest._id, serialNumber: serial.trim() } },
            },
            { projection: { items: 1 } }
        );
        const line = challan?.items?.find(
            (i: any) => String(i.serviceRequestId) === String(serviceRequest._id) && String(i.serialNumber).trim() === serial.trim()
        );
        return String(line?.receiveDetails?.remarks ?? "").trim();
    } catch (error) {
        console.error(`Could not read service center remarks for ${serial} on ${backDetails.challanNumber}:`, error);
        return "";
    }
}

export const generateDeliveryChallan = async (db: any, firmDetails: any, contactDetails: any, serviceRequest: any, updaterName: string, itemsToInclude?: string[]) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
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

    let productsForChallan = serviceRequest.servicedProducts;
    if (itemsToInclude) {
        productsForChallan = serviceRequest.servicedProducts.map((p: any) => ({ ...p, items: p.items.filter((i: any) => itemsToInclude.includes(i.serialNumber)) })).filter((p: any) => p.items.length > 0);
    }

    autoTable(doc, {
        startY: currentY,
        head: [['Customer Details', 'Product Details']],
        body: [[
            `Name: ${contactDetails.name}\nPhone: ${contactDetails.phone}\nAddress: ${contactDetails.address}`,
            productsForChallan.map((p: any) =>
                `${p.productName} - ${p.modelNo}\nSN: ${p.items.map((i: any) => i.serialNumber).join(', ')}`
            ).join('\n\n')
        ]],
        theme: 'grid',
        headStyles: { fillColor: [85, 85, 85], textColor: [255, 255, 255] },
        styles: { lineColor: [0, 0, 0], lineWidth: 0.2 }
    });

    let finalY = (doc as any).lastAutoTable.finalY + 10;

    const tableBody = [];
    let totalCharge = 0;
    let serviceChargeTotal = 0;
    let courierChargeTotal = 0;

    // Aggregate courier / return service charges across the whole request (not only last close update)
    const allUpdates: any[] = serviceRequest.statusUpdates || [];
    for (const upd of allUpdates) {
        const details = upd?.details || {};
        if (details.reversed || details.voided) continue;

        if (upd.status === "back_from_service") {
            const inbound = Number(details.inboundCourierCharge ?? details.courierCharge) || 0;
            const svcReturn = Number(details.serviceChargeOnReturn ?? details.repairCost) || 0;
            courierChargeTotal += inbound;
            serviceChargeTotal += svcReturn;
        }

        // Outbound courier from manual send / transport challan share
        if (Number(details.outboundCourierCharge) > 0) {
            courierChargeTotal += Number(details.outboundCourierCharge) || 0;
        }

        // Terminal/replacement receive charges posted as informationUpdated
        if (upd.status === "informationUpdated") {
            courierChargeTotal += Number(details.inboundCourierCharge ?? details.courierCharge) || 0;
            serviceChargeTotal += Number(details.serviceChargeOnReturn ?? details.repairCost) || 0;
        }
    }

    // Replace the Resolution Details table building loop with this updated loop:
    
    for (const serial of itemsToInclude ?? []) {
        const updatesForItem = serviceRequest.statusUpdates.filter((upd: any) => upd.details.item === serial);
        updatesForItem.sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        const lastUpdate = updatesForItem[0];

        // --- NEW: Find the specific item's closing date ---
        let closedDateStr = 'Date Unavailable';
        for (const p of serviceRequest.servicedProducts) {
            const item = p.items.find((i: any) => i.serialNumber === serial);
            if (item && item.closedAt) {
                closedDateStr = new Date(item.closedAt).toLocaleDateString();
                break;
            } else if (item) {
                 // Fallback to update date if it was closed before this feature
                 closedDateStr = lastUpdate ? new Date(lastUpdate.updatedAt).toLocaleDateString() : new Date().toLocaleDateString();
                 break;
            }
        }

        // Docket / courier from send & return updates for this serial
        const goneUpd = updatesForItem.find((u: any) => u.status === 'gone_for_service');
        const backUpd = updatesForItem.find((u: any) => u.status === 'back_from_service');
        let logisticsText = '';
        if (goneUpd?.details) {
            const g = goneUpd.details;
            if (g.docketNumber || g.trackingNumber) logisticsText += `Outbound Docket: ${g.docketNumber || g.trackingNumber}\n`;
            if (g.courierName) logisticsText += `Courier (Out): ${g.courierName}\n`;
        }
        if (backUpd?.details) {
            const b = backUpd.details;
            if (b.inboundDocketNumber || b.docketNumber) logisticsText += `Return Docket: ${b.inboundDocketNumber || b.docketNumber}\n`;
            if (b.courierName) logisticsText += `Courier (Return): ${b.courierName}\n`;
            if (b.inboundCourierCharge || b.courierCharge) {
                logisticsText += `Return Courier Charge: Rs. ${Number(b.inboundCourierCharge ?? b.courierCharge).toFixed(2)}\n`;
            }
            if (b.serviceChargeOnReturn || b.repairCost) {
                logisticsText += `Service Charge (Return): Rs. ${Number(b.serviceChargeOnReturn ?? b.repairCost).toFixed(2)}\n`;
            }
            const remarks = await serviceCenterRemarksFor(db, serviceRequest, serial, b);
            if (remarks) logisticsText += `Service Center Remarks: ${remarks}\n`;
        }

        if (lastUpdate) {
            let detailsText = logisticsText;
            const { details } = lastUpdate;
            if (details.resolution) {
                detailsText += `Resolution: ${details.resolution}\n`;
            }
            if (details.handoverNotes) {
                detailsText += `Notes: ${details.handoverNotes}\n`;
            }
            if (details.partsAndServices && details.partsAndServices.length > 0) {
                detailsText += `Parts: ${details.partsAndServices.map((p: any) => `${p.name} (Rs. ${p.cost})`).join(', ')}\n`;
            }
            if (details.replacements && details.replacements.length > 0) {
                detailsText += `Replacements: ${details.replacements.map((r: any) => `${r.oldSerial} -> ${r.newSerial}`).join(', ')}\n`;
            }
            if (details.customerPayableCharge) {
                detailsText += `Payable Charge: Rs. ${Number(details.customerPayableCharge).toFixed(2)}\n`;
                serviceChargeTotal += Number(details.customerPayableCharge);
            }
            if (details.chargeNotes) {
                detailsText += `Charge Notes: ${details.chargeNotes}\n`;
            }
            if (details.reason) {
                detailsText += `Reason: ${details.reason}\n`;
            }
            if (details.totalAmount) {
                serviceChargeTotal += Number(details.totalAmount);
            }
            if (details.paymentMode) {
                detailsText += `Payment Mode: ${details.paymentMode}\n`;
            }
            if (details.paymentReference) {
                detailsText += `Payment Ref: ${details.paymentReference}\n`;
            }
            
            // Format the left column to show Serial No and Date Closed
            const leftColText = `SN: ${serial}\nClosed: ${closedDateStr}`;
            tableBody.push([leftColText, detailsText.trim() || 'Status updated without details.']);
        } else {
            tableBody.push([`SN: ${serial}\nClosed: ${closedDateStr}`, logisticsText.trim() || 'Details not available.']);
        }
    }

    totalCharge = serviceChargeTotal + courierChargeTotal;

    // If still zero, fall back to intake overall + item charges
    if (totalCharge <= 0) {
        const itemCharges = (serviceRequest.servicedProducts || []).reduce(
            (sum: number, p: any) =>
                sum +
                (p.items || []).reduce(
                    (s: number, i: any) => s + (Number(i.serviceCharge) || 0),
                    0
                ),
            0
        );
        serviceChargeTotal = itemCharges + (Number(serviceRequest.overallServiceCharge) || 0);
        totalCharge = serviceChargeTotal;
    }

    if (tableBody.length > 0) {
        doc.text("Resolution Details", 14, finalY);
        finalY += 5;
        autoTable(doc, {
            startY: finalY,
            // Changed header to be more descriptive
            head: [['Item & Date', 'Resolution Details']], 
            body: tableBody,
            theme: 'grid',
            headStyles: { fillColor: [85, 85, 85], textColor: [255, 255, 255] },
            styles: { lineColor: [0, 0, 0], lineWidth: 0.2 },
            columnStyles: {
                1: { cellWidth: 120 }
            }
        });
        finalY = (doc as any).lastAutoTable.finalY;
    }

    if (totalCharge > 0 || serviceChargeTotal > 0 || courierChargeTotal > 0) {
        const chargeRows: any[] = [
            [{ content: 'Service Charges:', styles: { halign: 'right' } }, { content: `Rs. ${serviceChargeTotal.toFixed(2)}`, styles: { halign: 'right' } }],
            [{ content: 'Courier / Delivery Charges:', styles: { halign: 'right' } }, { content: `Rs. ${courierChargeTotal.toFixed(2)}`, styles: { halign: 'right' } }],
            [{ content: 'Total Amount to Collect:', styles: { halign: 'right', fontStyle: 'bold' } }, { content: `Rs. ${totalCharge.toFixed(2)}`, styles: { halign: 'right', fontStyle: 'bold' } }],
        ];
        autoTable(doc, {
            startY: finalY + 2,
            body: chargeRows,
            theme: 'grid',
        });
        finalY = (doc as any).lastAutoTable.finalY;
    }

    finalY += 20;

    doc.setFontSize(10);
    doc.text("Received the above mentioned product(s) in good condition.", 14, finalY);

    doc.text(`Issued By: ${updaterName}`, 14, finalY + 20);
    doc.line(14, finalY + 21, 80, finalY + 21);

    doc.text("Customer Signature", pageWidth - 14, finalY + 20, { align: 'right' });
    doc.line(pageWidth - 80, finalY + 21, pageWidth - 14, finalY + 21);

    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    return await uploadPdfToMinio(pdfBuffer, 'delivery-challans', serviceRequest.rmaCode, firmDetails._id);
};

export const generateSubscriptionReceipt = async (transaction: Transaction, firmDetails: any, adminName: string) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    let currentY = 20;

    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.text("PAYMENT RECEIPT", pageWidth / 2, currentY, { align: 'center' });
    currentY += 15;

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text("Smart Care Admin", 14, currentY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text("Gorakhpur, Uttar Pradesh, India", 14, currentY + 5);
    
    doc.text(`Receipt #: ${transaction.systemTransactionId}`, pageWidth - 14, currentY, { align: 'right' });
    doc.text(`Date: ${new Date(transaction.createdAt).toLocaleDateString()}`, pageWidth - 14, currentY + 5, { align: 'right' });
    
    currentY += 20;
    doc.line(14, currentY, pageWidth - 14, currentY);
    currentY += 10;

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text("Bill To:", 14, currentY);
    currentY += 7;
    doc.setFontSize(11);
    doc.setFont('helvetica', 'normal');
    doc.text(firmDetails.name, 14, currentY);
    doc.text(firmDetails.address || '', 14, currentY + 5);
    doc.text(`Phone: ${firmDetails.phone}`, 14, currentY + 10);
    
    currentY += 20;

    autoTable(doc, {
        startY: currentY,
        head: [['Description', 'Payment Mode', 'Bank Ref (if any)', 'Amount']],
        body: [[
            `Subscription Payment (${transaction.durationMonths} Months)`,
            transaction.paymentMode.toUpperCase().replace('_', ' '),
            transaction.bankTransactionId || '-',
            `${transaction.currency} ${transaction.amount.toFixed(2)}`
        ]],
        theme: 'grid',
        headStyles: { fillColor: [41, 41, 41], textColor: [255, 255, 255] },
        styles: { fontSize: 10, cellPadding: 5 }
    });

    currentY = (doc as any).lastAutoTable.finalY + 15;

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`Total Amount Paid: ${transaction.currency} ${transaction.amount.toFixed(2)}`, pageWidth - 14, currentY, { align: 'right' });

    currentY += 30;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(`Received By: ${adminName}`, 14, currentY);
    doc.line(14, currentY + 2, 80, currentY + 2);

    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text("This is a system generated receipt.", pageWidth / 2, 280, { align: 'center' });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    return await uploadPdfToMinio(pdfBuffer, 'receipts', transaction.systemTransactionId, firmDetails._id);
};

export async function regeneratePdfsForRequest(
    serviceRequest: ServiceRequest,
    db: any,
    firmDetails: any,
    contactDetails: any,
    onlyChallan: boolean = false
): Promise<string | null> {
    if (onlyChallan) {
        const lastUpdate = serviceRequest.statusUpdates.find((upd: any) => upd.status === serviceRequest.status);
        if (!lastUpdate) return null;
        const updaterDetails = await db.collection('users').findOne({ _id: lastUpdate.updatedByUserId });
        const allTerminalItems = serviceRequest.servicedProducts.flatMap(p => p.items).filter(i => ["closed", "rejected_for_service", "same_day_replacement"].includes(i.status)).map(i => i.serialNumber);
        return await generateDeliveryChallan(db, firmDetails, contactDetails, serviceRequest, updaterDetails?.name || 'N/A', allTerminalItems);
    } else {
        const creatorDetails = await db.collection('users').findOne({ _id: serviceRequest.createdByUserId });
        return await generateRmaSlip(db, firmDetails, contactDetails, serviceRequest, creatorDetails?.name || 'N/A');
    }
}

const FSR_HEAD = { fillColor: [85, 85, 85] as [number, number, number], textColor: [255, 255, 255] as [number, number, number] };
const FSR_STYLES = { lineColor: [0, 0, 0] as [number, number, number], lineWidth: 0.2, cellPadding: 3, fontSize: 10 };
const rs = (n: number) => `Rs. ${Number(n || 0).toFixed(2)}`;
const fsrDate = (v: any) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "N/A");

/**
 * Builds the Field Service Report the customer receives when a job is closed:
 * ticket and customer, product and what was found and done, the warranty check,
 * the charges and how they were paid, and the OTP verification.
 */
export const buildFieldServiceReport = (firmDetails: any, onSiteRequest: any, engineerName: string): jsPDF => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    let currentY = 20;
    const closure = onSiteRequest.closureDetails || {};

    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text(firmDetails.name, pageWidth / 2, currentY, { align: 'center' });
    currentY += 8;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    const addressLines = doc.splitTextToSize(firmDetails.address || "", pageWidth - 40);
    doc.text(addressLines, pageWidth / 2, currentY, { align: 'center' });
    currentY += (addressLines.length * 5);
    doc.text(`Email: ${firmDetails.email} | Phone: ${firmDetails.phone}`, pageWidth / 2, currentY, { align: 'center' });

    currentY += 5;
    doc.setLineWidth(0.5);
    doc.line(14, currentY, pageWidth - 14, currentY);
    currentY += 10;

    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text("Field Service Report (FSR)", pageWidth / 2, currentY, { align: 'center' });
    currentY += 15;

    autoTable(doc, {
        startY: currentY,
        head: [['Ticket Information', 'Customer Details']],
        body: [[
            `Ticket ID: ${onSiteRequest.ticketId}\nDate: ${new Date().toLocaleString()}\nAssigned Engineer: ${engineerName}\nBiller: ${onSiteRequest.billingDetails?.billerName || 'N/A'}\nBilling Date: ${onSiteRequest.billingDetails?.billingDate ? new Date(onSiteRequest.billingDetails.billingDate).toLocaleDateString() : 'N/A'}`,
            `Name: ${onSiteRequest.customerDetails.name}\nPhone: ${onSiteRequest.customerDetails.phone}\nAlternate Phone: ${onSiteRequest.customerDetails.alternatePhone || 'N/A'}\nPincode: ${onSiteRequest.customerDetails.pincode || 'N/A'}\nAddress: ${onSiteRequest.customerDetails.address}`
        ]],
        theme: 'grid',
        headStyles: FSR_HEAD,
        styles: FSR_STYLES
    });
    currentY = (doc as any).lastAutoTable.finalY + 10;

    const damaged: { name: string; note?: string }[] = closure.damagedItems || [];
    const damagedText = damaged.length > 0
        ? damaged.map((d) => `- ${d.name}${d.note ? ` (${d.note})` : ''}`).join('\n')
        : (closure.faultyParts || 'None');

    autoTable(doc, {
        startY: currentY,
        head: [['Product Details', 'Service Details']],
        body: [[
            `Product: ${onSiteRequest.productDetails.name}\nModel: ${onSiteRequest.productDetails.model || 'N/A'}\nSerial Number: ${onSiteRequest.productDetails.serialNumber || 'N/A'}\nReported Issue: ${onSiteRequest.productDetails.problemDescription}`,
            `Status: ${onSiteRequest.status.toUpperCase()}\nDamaged / Faulty:\n${damagedText}\nReplaced Parts: ${closure.replacedParts || 'None'}${closure.resolutionSummary ? `\nWhat was done: ${closure.resolutionSummary}` : ''}${closure.followUpRequired ? `\nFollow-up needed: ${closure.followUpNotes || 'Yes'}` : ''}`
        ]],
        theme: 'grid',
        headStyles: FSR_HEAD,
        styles: FSR_STYLES
    });
    currentY = (doc as any).lastAutoTable.finalY + 10;

    // --- DOA: the product was beyond repair and a new unit was handed over
    const doa = (onSiteRequest.doaRequests || []).find((d: any) => d.status === 'delivered');
    if (doa?.replacement) {
        autoTable(doc, {
            startY: currentY,
            head: [['Replacement (product beyond repair)', '']],
            body: [
                ['Faulty unit taken back', `${doa.productName || onSiteRequest.productDetails.name}${doa.modelNo ? ` (${doa.modelNo})` : ''}\nSerial Number: ${doa.faultySerialNumber}`],
                ['Why it can\'t be repaired', doa.reason],
                ['New unit handed over', `${doa.replacement.productName}${doa.replacement.modelNo ? ` (${doa.replacement.modelNo})` : ''}\nSerial Number: ${doa.replacement.serialNumber}`],
            ],
            theme: 'grid',
            headStyles: FSR_HEAD,
            styles: FSR_STYLES,
            columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' } }
        });
        currentY = (doc as any).lastAutoTable.finalY + 10;
    }

    // --- Warranty
    const warranty = onSiteRequest.warranty;
    const carryOver = onSiteRequest.warrantyCarryOver;
    if (warranty) {
        const decision = warranty.override?.decision ?? warranty.decision;
        const reasons: string[] = (warranty.reasons || []).map((r: string) => (WARRANTY_REASON_LABELS as Record<string, string>)[r] || r);
        autoTable(doc, {
            startY: currentY,
            head: [['Warranty', '']],
            body: [
                ['Decision', decision === 'in_warranty' ? 'In warranty' : 'Out of warranty'],
                ...(reasons.length > 0 ? [['Because', reasons.join(', ')]] : []),
                [carryOver ? 'Original purchase' : 'Date of sale', fsrDate(warranty.saleDate)],
                ...(carryOver ? [['Replaced unit', `This unit replaced ${carryOver.replacedSerialNumber || 'an earlier unit'} (${carryOver.reference}). Its warranty counts from the original purchase.`]] : []),
                ['Warranty period', warranty.warrantyMonths != null ? `${warranty.warrantyMonths} months` : 'N/A'],
                ['Warranty ends', fsrDate(warranty.expiresOn)],
                ...(warranty.override ? [['Reviewed by the office', warranty.override.reason]] : []),
            ],
            theme: 'grid',
            headStyles: FSR_HEAD,
            styles: FSR_STYLES,
            columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' } }
        });
        currentY = (doc as any).lastAutoTable.finalY + 10;
    }

    // --- Charges and payment
    const billing = onSiteRequest.billing;
    const payment = onSiteRequest.payment;
    const bold = (content: string) => ({ content, styles: { fontStyle: 'bold' as const } });
    const right = (content: string, fontStyle: 'bold' | 'normal' = 'normal') => ({ content, styles: { halign: 'right' as const, fontStyle } });
    if (billing) {
        const covered = Math.round((billing.partsCost + billing.serviceCharge - billing.amountDue) * 100) / 100;
        const partsText = (billing.parts || []).map((p: any) => `${p.name}${p.quantity > 1 ? ` x${p.quantity}` : ''}`).join(', ');
        const rows: any[] = [
            ...(partsText ? [['Parts replaced', right(partsText)]] : []),
            ...(billing.partsCost > 0 ? [['Parts cost', right(rs(billing.partsCost))]] : []),
            ...(billing.serviceCharge > 0 ? [['Service charge', right(rs(billing.serviceCharge))]] : []),
            ...(covered > 0 ? [[billing.warranty === 'in_warranty' ? 'Covered by warranty' : 'Adjustment', right(`- ${rs(covered)}`)]] : []),
            [bold('Total payable by customer'), right(rs(billing.amountDue), 'bold')],
        ];
        if (payment) {
            rows.push(['Payment mode', right(payment.mode === 'online' ? 'Online' : 'Cash')]);
            if (payment.reference) rows.push(['Payment reference', right(payment.reference)]);
            rows.push([bold('Amount collected'), right(rs(payment.amountCollected), 'bold')]);
            if (payment.balance > 0) rows.push([bold('Balance due'), right(rs(payment.balance), 'bold')]);
        } else if (billing.amountDue > 0) {
            rows.push([bold('Balance due'), right(rs(billing.amountDue), 'bold')]);
        } else {
            rows.push(['Payment', right(doa ? 'Nothing to pay (replaced under warranty)' : billing.warranty === 'in_warranty' ? 'Nothing to pay (covered by warranty)' : 'Nothing to pay')]);
        }
        autoTable(doc, {
            startY: currentY,
            head: [['Charges & Payment', '']],
            body: rows,
            theme: 'grid',
            headStyles: FSR_HEAD,
            styles: FSR_STYLES,
            columnStyles: { 0: { cellWidth: 70 } }
        });
    } else {
        // Jobs closed before charges were itemised.
        const serviceCharge = closure.serviceCharge || 0;
        autoTable(doc, {
            startY: currentY,
            body: [[{ content: 'Total Service Charge:', styles: { halign: 'right', fontStyle: 'bold' } }, { content: rs(serviceCharge), styles: { halign: 'right' } }]],
            theme: 'grid',
            styles: { lineColor: [0, 0, 0], lineWidth: 0.2 }
        });
    }
    currentY = (doc as any).lastAutoTable.finalY + 15;

    if (currentY > pageHeight - 60) {
        doc.addPage();
        currentY = 25;
    }

    doc.setFontSize(10);
    doc.setFont('helvetica', 'italic');
    if (closure.closureOtpUsed) {
        doc.text(`✓ Job closed and verified digitally by customer via OTP: ${closure.closureOtpUsed}`, 14, currentY);
    } else {
        doc.text("Job closed without digital OTP verification.", 14, currentY);
    }

    currentY += 25;
    doc.setFont('helvetica', 'normal');
    doc.text(`Engineer Signature: ${engineerName}`, 14, currentY);
    doc.line(14, currentY + 1, 80, currentY + 1);

    doc.text("Customer Signature", pageWidth - 14, currentY, { align: 'right' });
    doc.line(pageWidth - 80, currentY + 1, pageWidth - 14, currentY + 1);

    doc.setFontSize(8);
    doc.setTextColor(150);
    doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });
    return doc;
};

export const generateFieldServiceReport = async (firmDetails: any, onSiteRequest: any, engineerName: string) => {
    const doc = buildFieldServiceReport(firmDetails, onSiteRequest, engineerName);
    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    return await uploadPdfToMinio(pdfBuffer, 'fsr', onSiteRequest.ticketId, firmDetails._id);
};

export const generateDirectStockBillInvoice = async (firmDetails: any, bill: DirectStockBill) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    let currentY = 18;

    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text(firmDetails.name || 'Smart Care', pageWidth / 2, currentY, { align: 'center' });
    currentY += 7;

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    if (firmDetails.address) {
        const addressLines = doc.splitTextToSize(firmDetails.address, pageWidth - 36);
        doc.text(addressLines, pageWidth / 2, currentY, { align: 'center' });
        currentY += addressLines.length * 4.5;
    }
    doc.text(`Phone: ${firmDetails.phone || 'N/A'} | Email: ${firmDetails.email || 'N/A'}`, pageWidth / 2, currentY, { align: 'center' });

    currentY += 6;
    doc.line(14, currentY, pageWidth - 14, currentY);
    currentY += 10;

    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text("SERVICE STOCK BILL / INVOICE", pageWidth / 2, currentY, { align: 'center' });
    currentY += 12;

    autoTable(doc, {
        startY: currentY,
        head: [['Bill Details', 'Customer Details']],
        body: [[
            `Bill No: ${bill.billNumber}\nBill Date: ${new Date(bill.billing.billDate).toLocaleDateString()}\nGenerated On: ${new Date(bill.createdAt).toLocaleString()}\nCreated By: ${bill.createdByName}`,
            `Name: ${bill.customer.name}\nPhone: ${bill.customer.phone}\nAlternate Phone: ${bill.customer.alternatePhone || 'N/A'}\nGST No: ${bill.customer.gstNumber || 'N/A'}\nAddress: ${bill.customer.address || 'N/A'}`
        ]],
        theme: 'grid',
        headStyles: { fillColor: [45, 45, 45], textColor: [255, 255, 255] },
        styles: { fontSize: 9.5, cellPadding: 3, lineColor: [180, 180, 180], lineWidth: 0.2 }
    });

    currentY = (doc as any).lastAutoTable.finalY + 10;

    autoTable(doc, {
        startY: currentY,
        head: [['#', 'Product', 'Model', 'Company', 'Serial No.', 'Qty', 'Unit Price', 'Total']],
        body: [[
            1,
            bill.productName,
            bill.modelNo || 'N/A',
            bill.companyName || 'N/A',
            bill.serialNumber,
            bill.billing.quantity,
            `Rs. ${bill.billing.unitPrice.toFixed(2)}`,
            `Rs. ${(bill.billing.unitPrice * bill.billing.quantity).toFixed(2)}`
        ]],
        theme: 'grid',
        headStyles: { fillColor: [65, 65, 65], textColor: [255, 255, 255] },
        styles: { fontSize: 9, cellPadding: 3, lineColor: [180, 180, 180], lineWidth: 0.2 },
        columnStyles: {
            0: { cellWidth: 10 },
            5: { halign: 'right' },
            6: { halign: 'right' },
            7: { halign: 'right' }
        }
    });

    currentY = (doc as any).lastAutoTable.finalY + 8;
    const subtotal = bill.billing.unitPrice * bill.billing.quantity;

    autoTable(doc, {
        startY: currentY,
        body: [
            ['Subtotal', `Rs. ${subtotal.toFixed(2)}`],
            ['Discount', `Rs. ${bill.billing.discount.toFixed(2)}`],
            [`Tax (${bill.billing.taxPercent.toFixed(2)}%)`, `Rs. ${bill.billing.taxAmount.toFixed(2)}`],
            ['Round Off', `Rs. ${(bill.billing.roundOff || 0).toFixed(2)}`],
            [{ content: 'Total Amount', styles: { fontStyle: 'bold' } }, { content: `Rs. ${bill.billing.totalAmount.toFixed(2)}`, styles: { fontStyle: 'bold' } }],
            ['Payment Mode', bill.billing.paymentMode.replace('_', ' ').toUpperCase()],
            ['Payment Reference', bill.billing.paymentReference || 'N/A']
        ],
        theme: 'grid',
        margin: { left: pageWidth - 90 },
        styles: { fontSize: 9.5, cellPadding: 3, lineColor: [180, 180, 180], lineWidth: 0.2 },
        columnStyles: {
            0: { cellWidth: 42, halign: 'right' },
            1: { cellWidth: 34, halign: 'right' }
        }
    });

    currentY = (doc as any).lastAutoTable.finalY + 12;
    if (bill.billing.notes) {
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.text("Notes:", 14, currentY);
        doc.setFont('helvetica', 'normal');
        doc.text(doc.splitTextToSize(bill.billing.notes, pageWidth - 28), 14, currentY + 5);
    }

    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text("This is a system generated invoice for direct service-stock billing.", pageWidth / 2, pageHeight - 14, { align: 'center' });

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    return await uploadPdfToMinio(pdfBuffer, 'direct-stock-bills', bill.billNumber, firmDetails._id);
};
