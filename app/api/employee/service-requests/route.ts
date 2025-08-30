// /api/employee/service-requests/route.ts 

import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";
import jsPDF from "jspdf";
import autoTable from 'jspdf-autotable';
import JsBarcode from 'jsbarcode';
import * as Minio from "minio";
// --- CHANGE: Import the canvas library --- 
import { createCanvas } from 'canvas';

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

    // IMPORTANT: This URL should match your public MinIO endpoint. 
    const fileUrl = `https://storage.ansh.ltd/${bucketName}/${objectName}`;
    return fileUrl;
}


// Verifies the user's JWT token and role. 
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

export async function GET(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }

    const firmId = decodedToken.firmId;

    try {
        const { db } = await connectToDatabase();

        const requests = await db.collection('serviceRequests').aggregate([
            { $match: { firmId: new ObjectId(firmId as string) } },
            { $sort: { updatedAt: -1 } },
            { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
            { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
            { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'updaterDetails' } },
            { $unwind: { path: "$updaterDetails", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'users', localField: 'statusUpdates.editedByUserId', foreignField: '_id', as: 'editorDetails' } },
            { $unwind: { path: "$editorDetails", preserveNullAndEmptyArrays: true } },
            { $unwind: { path: "$servicedProducts", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'products', localField: 'servicedProducts.productId', foreignField: '_id', as: 'productInfo' } },
            { $unwind: { path: "$productInfo", preserveNullAndEmptyArrays: true } },
            { $lookup: { from: 'companies', localField: 'productInfo.companyId', foreignField: '_id', as: 'companyInfo' } },
            { $unwind: { path: "$companyInfo", preserveNullAndEmptyArrays: true } },
            {
                $group: {
                    _id: '$_id',
                    doc: { $first: '$$ROOT' },
                    requesterInfo: { $first: '$requesterInfo' },
                    creatorDetails: { $first: '$creatorDetails' },
                    statusUpdates: {
                        $addToSet: {
                            _id: '$statusUpdates._id',
                            status: '$statusUpdates.status',
                            updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: { $ifNull: ['$updaterDetails.name', 'Unknown'] },
                            details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt',
                            editedBy: { $ifNull: ['$editorDetails.name', null] }
                        }
                    },
                    servicedProducts: {
                        $addToSet: {
                            $cond: {
                                if: { $eq: [{ $type: "$servicedProducts" }, "missing"] },
                                then: null,
                                else: {
                                    productId: { $toString: '$servicedProducts.productId' },
                                    productName: '$productInfo.name',
                                    model: '$productInfo.modelNo',
                                    companyId: { $toString: '$companyInfo._id' },
                                    companyName: '$companyInfo.name',
                                    quantity: '$servicedProducts.quantity',
                                    items: '$servicedProducts.items'
                                }
                            }
                        }
                    }
                }
            },
            {
                $project: {
                    _id: 0,
                    id: { $toString: '$_id' },
                    rmaCode: '$doc.rmaCode',
                    requesterInfo: 1,
                    servicedProducts: {
                        $filter: {
                            input: "$servicedProducts",
                            as: "item",
                            cond: { $ne: ["$$item", null] }
                        }
                    },
                    billReferenceNo: '$doc.billReferenceNo',
                    billImage: '$doc.billImageUrl',
                    status: '$doc.status',
                    statusUpdates: {
                        $map: {
                            input: '$statusUpdates', as: 'update', in: {
                                id: { $toString: '$$update._id' },
                                status: '$$update.status',
                                updatedAt: '$$update.updatedAt',
                                // --- FIX: Removed duplicated code block --- 
                                updatedBy: '$$update.updatedBy',
                                details: '$$update.details',
                                editedAt: '$$update.editedAt',
                                editedBy: '$$update.editedBy'
                            }
                        }
                    },
                    createdBy: { $ifNull: ['$creatorDetails.name', 'Unknown'] },
                    createdAt: '$doc.createdAt',
                    updatedAt: '$doc.updatedAt',
                    overallServiceCharge: { $ifNull: ['$doc.overallServiceCharge', 0] },
                    rmaSlipUrl: '$doc.rmaSlipUrl',
                    finalChallanUrl: '$doc.finalChallanUrl'
                }
            }
        ]).toArray();

        return NextResponse.json(requests);

    } catch (err) {
        console.error("Failed to fetch service requests:", err);
        return NextResponse.json({ error: "An internal server error occurred while fetching requests." }, { status: 500 });
    }
}


// Handles POST requests to create a new service request. 
export async function POST(request: NextRequest) {
    const { decodedToken, error } = await verifyUser(request);
    if (error) { return error; }
    const firmId = decodedToken.firmId;
    const userId = decodedToken.id;

    try {
        const body = await request.json();
        const { contactId, servicedProducts, billReferenceNo, billImageUrl, overallServiceCharge } = body;

        if (!contactId || !servicedProducts || servicedProducts.length === 0) {
            return NextResponse.json({ error: "Missing required fields (contactId, servicedProducts)." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId as string) });
        const creatorName = userDetails ? userDetails.name : 'N/A';
        const rmaCode = `${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;

        const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId as string) });
        const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId) });

        if (!firmDetails || !contactDetails) {
            return NextResponse.json({ error: "Could not find firm or contact details to generate RMA slip." }, { status: 404 });
        }

        const doc = new jsPDF();
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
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
        JsBarcode(canvas, rmaCode, { height: 40, displayValue: false });
        const barcodeDataUrl = canvas.toDataURL('image/png');

        doc.addImage(barcodeDataUrl, 'PNG', pageWidth - 64, 15, 50, 20);
        doc.setFontSize(10);
        doc.text(`RMA#: ${rmaCode}`, pageWidth - 14, 40, { align: 'right' });
        doc.text(`Date: ${new Date().toLocaleDateString()}`, pageWidth - 14, 45, { align: 'right' });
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
        const tableBody = servicedProducts.flatMap((p: any) =>
            p.items.map((item: any) => {
                const charge = !item.inWarranty ? (p.baseServiceCharge || 0) : 0;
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
        if (grandTotal > 0) {
        doc.setFontSize(8);
        doc.setFont('helvetica', 'italic');
        doc.text("* This is just an estimate. Final service charge will be calculated based on the items used for the service.", 14, finalY);
        finalY += 5; // Adjust vertical position
        }

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');

// Signature for the firm's representative
        doc.text(`Generated By: ${creatorName}`, 14, finalY + 15);
        doc.line(14, finalY + 16, 80, finalY + 16); // Signature line
        doc.text("Authorized Signature", 14, finalY + 20);

        doc.setFontSize(8);
        doc.setTextColor(150); // Set text to gray
        doc.text("Powered by Smart Care", pageWidth / 2, pageHeight - 10, { align: 'center' });
        const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
        const rmaSlipUrl = await uploadPdfToMinio(pdfBuffer, 'slips', rmaCode);

        const newServiceRequest = {
            firmId: new ObjectId(firmId as string),
            contactId: new ObjectId(contactId),
            rmaCode,
            status: 'in_for_service',
            billReferenceNo: billReferenceNo || null,
            billImageUrl: billImageUrl || null,
            overallServiceCharge: Number(overallServiceCharge) || 0,
            rmaSlipUrl: rmaSlipUrl,
            finalChallanUrl: null,
            createdByUserId: new ObjectId(userId as string),
            createdAt: new Date(),
            updatedAt: new Date(),
            servicedProducts: servicedProducts.map((p: any) => ({
                productId: new ObjectId(p.productId),
                productName: p.productName,
                model: p.model,
                companyId: new ObjectId(p.companyId),
                companyName: p.companyName,
                quantity: p.quantity,
                items: p.items.map((item: any) => ({
                    serialNumber: item.serialNumber,
                    problemDescription: item.problemDescription,
                    purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null,
                    inWarranty: item.inWarranty,
                    serviceCharge: !item.inWarranty ? (p.baseServiceCharge || 0) : 0,
                })),
            })),
            statusUpdates: [{
                _id: new ObjectId(),
                status: 'in_for_service',
                updatedAt: new Date(),
                updatedByUserId: new ObjectId(userId as string),
                details: { notes: 'Service request created.' }
            }],
        };

        const result = await db.collection('serviceRequests').insertOne(newServiceRequest);

        // --- START: SEND WHATSAPP MESSAGE ON CREATION ---
        if (contactDetails && contactDetails.phone) {
            const creationPayload = {
                templateName: "rma_generation",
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
                                    "link": rmaSlipUrl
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
                                "text": firmDetails.name
                            },
                            {
                                "type": "text",
                                "text": rmaCode
                            }
                        ]
                    }
                ]
            };
            await sendWhatsAppMessage(creationPayload);
        }
        // --- END: SEND WHATSAPP MESSAGE ON CREATION ---

        const createdRequest = { id: result.insertedId.toString(), rmaCode: newServiceRequest.rmaCode };
        return NextResponse.json(createdRequest, { status: 201 });

    } catch (err) {
        console.error("Failed to create service request:", err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: "An internal server error occurred.", details: errorMessage }, { status: 500 });
    }
}