// lib/services/serviceRequest.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { type ServiceRequest, type ServiceStatus, type StatusUpdate, type ServicedProduct, type ServicedItem } from "@/lib/models/serviceRequest.model";
import { generateRmaSlip, generateDeliveryChallan, regeneratePdfsForRequest, deletePdfFromMinio } from "@/lib/pdf-utils";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";
// --- IMPORT THE STOCK SERVICE ---
import { markReplacementStockAsUsed } from "./replacementStock.service";

/**
 * Calculates the overall status of a service request based on the statuses of its items.
 * @param servicedProducts - The array of serviced products in the request.
 * @returns The calculated overall status.
 */
function calculateOverallStatus(servicedProducts: ServicedProduct[]): ServiceStatus {
    const allItems = servicedProducts.flatMap(p => p.items);
    if (allItems.length === 0) {
        return 'in_for_service'; // Default status for an empty request
    }

    const statuses = allItems.map(item => item.status);

    // --- Rule 1: Check for the Terminal Condition ---
    // If ALL items are in a terminal state, the overall request is 'closed'.
    const terminalStatuses: ServiceStatus[] = ["closed", "rejected_for_service", "same_day_replacement"];
    if (statuses.every(s => terminalStatuses.includes(s))) {
        return 'closed';
    }

    // --- Rule 2: Check for Status Precedence ---
    // This array defines the hierarchy from highest precedence to lowest.
    // The function will return the first status it finds from this list.
    const precedenceOrder: ServiceStatus[] = [
        'in_house_repair',
        'gone_for_service',
        'back_from_service'
    ];

    for (const status of precedenceOrder) {
        if (statuses.includes(status)) {
            // As soon as we find the highest-ranking status present, we return it.
            return status;
        }
    }

    // --- Rule 3: Default Fallback Status ---
    // If the request isn't closed and contains no higher-precedence statuses,
    // the overall status is 'in_for_service' (as long as it's not closed).
    return 'in_for_service';
}

/**
 * Creates a new service request, generates the RMA slip, and sends a notification.
 * @param requestData - The data for the new service request.
 * @param firmId - The ID of the firm creating the request.
 * @param userId - The ID of the user creating the request.
 * @returns The newly created service request document.
 */
export async function createServiceRequest(
    requestData: any,
    firmId: string,
    userId: string
): Promise<ServiceRequest> {
    const { db } = await connectToDatabase();
    const { contactId, servicedProducts, billReferenceNo, billImageUrl, overallServiceCharge } = requestData;

    if (!contactId || !servicedProducts || servicedProducts.length === 0) {
        throw new Error("Missing required fields (contactId, servicedProducts).");
    }

    const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });
    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId) });

    if (!firmDetails || !contactDetails || !userDetails) {
        throw new Error("Could not find firm, contact, or user details to process the request.");
    }

    if (firmDetails.subscriptionTier === 'basic' && (firmDetails.monthlyRequestCount ?? 0) >= 100) {
        throw new Error("You have reached the 100 service requests limit for the Basic plan this month.");
    }

    if (firmDetails.subscriptionTier === 'advanced' && (firmDetails.monthlyRequestCount ?? 0) >= 200) {
        throw new Error("You have reached the 200 service requests limit for the Advanced plan this month.");
    }

    const rmaCode = `${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;

    const newServiceRequest: Omit<ServiceRequest, '_id'> = {
        firmId: new ObjectId(firmId),
        contactId: new ObjectId(contactId),
        rmaCode,
        status: 'in_for_service',
        billReferenceNo: billReferenceNo || null,
        billImageUrl: billImageUrl || null,
        overallServiceCharge: Number(overallServiceCharge) || 0,
        rmaSlipUrl: null, // Will be populated after generation
        finalChallanUrl: null,
        createdByUserId: new ObjectId(userId),
        createdAt: new Date(),
        updatedAt: new Date(), // Set initial updatedAt
        servicedProducts: servicedProducts.map((p: any) => ({
            productId: new ObjectId(p.productId),
            productName: p.productName,
            modelNo: p.modelNo, // <-- FIX: Changed from 'model'
            companyId: new ObjectId(p.companyId),
            companyName: p.companyName,
            quantity: p.quantity,
            items: p.items.map((item: any) => ({
                serialNumber: item.serialNumber,
                problemDescription: item.problemDescription,
                purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null,
                inWarranty: item.inWarranty,
                serviceCharge: item.serviceCharge || 0,
                status: 'in_for_service', // Initial status for each item
            })),
        })),
        statusUpdates: [{
            _id: new ObjectId(),
            status: 'in_for_service',
            updatedAt: new Date(), // Match main document's updatedAt
            updatedByUserId: new ObjectId(userId),
            details: { notes: 'Service request created.' }
        }],
        serviceCenterStatusUpdates: [],
    };

    // Use the updatedAt timestamp from the new request object for consistency
    newServiceRequest.updatedAt = newServiceRequest.statusUpdates[0].updatedAt;

    const rmaSlipUrl = await generateRmaSlip(db, firmDetails, contactDetails, newServiceRequest, userDetails.name);

    const finalRequestDoc = { ...newServiceRequest, rmaSlipUrl };
    const result = await db.collection('serviceRequests').insertOne(finalRequestDoc as any);

    await db.collection('firms').updateOne(
        { _id: new ObjectId(firmId) },
        { $inc: { monthlyRequestCount: 1 } }
    );

    try {
        if (contactDetails.phone && rmaSlipUrl) {
            await sendWhatsAppMessage({
                templateName: "rma_generation",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "header", parameters: [{ type: "document", document: { link: rmaSlipUrl } }] },
                    {
                        type: "body", parameters: [
                            { type: "text", text: contactDetails.name },
                            { type: "text", text: firmDetails.name },
                            { type: "text", text: rmaCode }
                        ]
                    }
                ]
            });
        }
    } catch (notificationError) {
        console.error(`Failed to send WhatsApp notification for RMA ${rmaCode}, but the service request was created successfully. Error:`, notificationError);
    }

    return { ...finalRequestDoc, _id: result.insertedId };
}

/**
 * Updates the status of a specific item within a service request.
 */
export async function updateServiceRequestItemStatus(
    serviceId: string,
    serialNumber: string,
    firmId: string,
    userId: string,
    newStatus: ServiceStatus,
    details: Record<string, any>
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) {
        throw new Error("Service request not found or access denied.");
    }

    // --- NEW LOGIC: Handle Replacement from Stock ---
    if (details.replacementStockId) {
        try {
            const stockItem = await markReplacementStockAsUsed(
                details.replacementStockId,
                firmId,
                serviceId,
                serialNumber
            );
            if (!stockItem) {
                throw new Error("Selected replacement stock item could not be used or was not found.");
            }
            // Overwrite/set details.replacements to ensure it's correct
            details.replacements = [{ oldSerial: serialNumber, newSerial: stockItem.serialNumber }];
        } catch (stockError: any) {
            throw new Error(`Failed to use replacement stock: ${stockError.message}`);
        }
    }
    // --- END NEW LOGIC ---

    let itemUpdated = false;
    const updatedServicedProducts = existingRequest.servicedProducts.map(product => {
        const updatedItems = product.items.map(item => {
            if (item.serialNumber === serialNumber) {
                itemUpdated = true;
                return { ...item, status: newStatus };
            }
            return item;
        });
        return { ...product, items: updatedItems };
    });

    if (!itemUpdated) {
        throw new Error("Item with the specified serial number not found in this service request.");
    }

    const overallStatus = calculateOverallStatus(updatedServicedProducts);
    const updateTime = new Date(); // Use a single timestamp

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: newStatus,
        updatedAt: updateTime, // Use consistent time
        updatedByUserId: new ObjectId(userId),
        details: {
            ...details,
            item: serialNumber,
            from: existingRequest.servicedProducts.flatMap(p => p.items).find(i => i.serialNumber === serialNumber)?.status,
            to: newStatus
        },
    };

    const updateOperation: any = {
        $set: {
            status: overallStatus,
            servicedProducts: updatedServicedProducts,
            updatedAt: updateTime // Update main doc time
        },
        $push: { statusUpdates: newLogEntry }
    };

    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    const terminalStatuses: ServiceStatus[] = ["closed", "same_day_replacement", "rejected_for_service"];
    if (terminalStatuses.includes(newStatus)) {
        const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });

        if (firmDetails && contactDetails && userDetails) {
            const allTerminalItems = updatedServicedProducts.flatMap(p => p.items).filter(i => terminalStatuses.includes(i.status)).map(i => i.serialNumber);
            const challanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, { ...existingRequest, status: newStatus, statusUpdates: [...existingRequest.statusUpdates, newLogEntry] }, userDetails.name, allTerminalItems);
            updateOperation.$set.finalChallanUrl = challanUrl;

            if (challanUrl && contactDetails.phone) {
                try {
                     await sendWhatsAppMessage({
                        templateName: "delivery",
                        language: "en",
                        phoneNumber: contactDetails.phone,
                        customer_name: contactDetails.name,
                        components: [
                            { type: "header", parameters: [{ type: "document", document: { link: challanUrl } }] },
                            {
                                type: "body", parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: existingRequest.rmaCode }
                                ]
                            }
                        ]
                    });
                } catch (notificationError) {
                    console.error(`Failed to send delivery notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
                }
            }
        }
    } else {
        if (contactDetails && contactDetails.phone) {
            const productForItem = updatedServicedProducts.find(p => p.items.some(i => i.serialNumber === serialNumber));

            if (productForItem) {
                const statusLabel = newStatus.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                const statusText = `- ${productForItem.productName} (${serialNumber}): *${statusLabel}*`;

                 try {
                    await sendWhatsAppMessage({
                        templateName: "service_request_item_update",
                        language: "en",
                        phoneNumber: contactDetails.phone,
                        customer_name: contactDetails.name,
                        components: [
                            {
                                type: "body", parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: existingRequest.rmaCode },
                                    { type: "text", text: statusText }
                                ]
                            }
                        ]
                    });
                } catch (notificationError) {
                     console.error(`Failed to send item status update notification for RMA ${existingRequest.rmaCode}, Item ${serialNumber}. Error:`, notificationError);
                }
            }
        }
    }


    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);

    return true;
}

export async function batchUpdateServiceRequestItemStatus(
    serviceId: string,
    firmId: string,
    userId: string,
    updates: { serialNumber: string, newStatus: ServiceStatus, details: Record<string, any> }[]
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) {
        throw new Error("Service request not found or access denied.");
    }

    const newLogEntries: StatusUpdate[] = [];
    let updatedServicedProducts = existingRequest.servicedProducts;
    let anyTerminal = false;
    const updateTime = new Date(); // Use a single timestamp for the batch

    for (const update of updates) {
        const { serialNumber, newStatus, details } = update;
        let itemUpdated = false;

        // --- NEW LOGIC: Handle Replacement from Stock in Batch ---
        if (details.replacementStockId) {
            try {
                const stockItem = await markReplacementStockAsUsed(
                    details.replacementStockId,
                    firmId,
                    serviceId,
                    serialNumber
                );
                if (!stockItem) {
                    throw new Error(`Selected stock item for ${serialNumber} could not be used.`);
                }
                // Overwrite/set details.replacements to ensure it's correct
                details.replacements = [{ oldSerial: serialNumber, newSerial: stockItem.serialNumber }];
            } catch (stockError: any) {
                throw new Error(`Failed to use replacement stock for ${serialNumber}: ${stockError.message}`);
            }
        }
        // --- END NEW LOGIC ---

        updatedServicedProducts = updatedServicedProducts.map(product => {
            const updatedItems = product.items.map(item => {
                if (item.serialNumber === serialNumber) {
                    itemUpdated = true;
                    const fromStatus = item.status;
                    newLogEntries.push({
                        _id: new ObjectId(),
                        status: newStatus,
                        updatedAt: updateTime, // Use consistent time
                        updatedByUserId: new ObjectId(userId),
                        details: { ...details, item: serialNumber, from: fromStatus, to: newStatus },
                    });
                    return { ...item, status: newStatus };
                }
                return item;
            });
            return { ...product, items: updatedItems };
        });

        if (!itemUpdated) {
            throw new Error(`Item with serial number ${serialNumber} not found.`);
        }
        if (["closed", "same_day_replacement", "rejected_for_service"].includes(newStatus)) {
            anyTerminal = true;
        }
    }

    const overallStatus = calculateOverallStatus(updatedServicedProducts);

    const updateOperation: any = {
        $set: {
            status: overallStatus,
            servicedProducts: updatedServicedProducts,
            updatedAt: updateTime // Update main doc time
        },
        $push: { statusUpdates: { $each: newLogEntries } }
    };

    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    if (anyTerminal) {
        const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });

        if (firmDetails && contactDetails && userDetails) {
            const allTerminalItems = updatedServicedProducts.flatMap(p => p.items).filter(i => ["closed", "same_day_replacement", "rejected_for_service"].includes(i.status)).map(i => i.serialNumber);
            const challanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, { ...existingRequest, servicedProducts: updatedServicedProducts, statusUpdates: [...existingRequest.statusUpdates, ...newLogEntries] }, userDetails.name, allTerminalItems);
            updateOperation.$set.finalChallanUrl = challanUrl;

            if (challanUrl && contactDetails.phone) {
                 try {
                    await sendWhatsAppMessage({
                        templateName: "delivery",
                        language: "en",
                        phoneNumber: contactDetails.phone,
                        customer_name: contactDetails.name,
                        components: [
                            { type: "header", parameters: [{ type: "document", document: { link: challanUrl } }] },
                            {
                                type: "body", parameters: [
                                    { type: "text", text: contactDetails.name },
                                    { type: "text", text: existingRequest.rmaCode }
                                ]
                            }
                        ]
                    });
                } catch (notificationError) {
                    console.error(`Failed to send batch delivery notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
                }
            }
        }
    }

    // Send batch item update notification only if *no* terminal status was included
    if (!anyTerminal && contactDetails && contactDetails.phone) {
        const statusTexts = updates.map(update => {
            const { serialNumber, newStatus } = update;
            const productForItem = updatedServicedProducts.find(p => p.items.some(i => i.serialNumber === serialNumber));

            if (productForItem) {
                const statusLabel = newStatus.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
                return `- ${productForItem.productName} (${serialNumber}): *${statusLabel}*`;
            }
            return null;
        }).filter((text): text is string => text !== null);

        if (statusTexts.length > 0) {
            // Using ', ' as a separator to avoid newlines which might invalidate the message.
            const combinedStatusText = statusTexts.join(', ');
            try {
                await sendWhatsAppMessage({
                    templateName: "service_request_item_update",
                    language: "en",
                    phoneNumber: contactDetails.phone,
                    customer_name: contactDetails.name,
                    components: [
                        {
                            type: "body",
                            parameters: [
                                { type: "text", text: contactDetails.name },
                                { type: "text", text: existingRequest.rmaCode },
                                { type: "text", text: combinedStatusText }
                            ]
                        }
                    ]
                });
            } catch (error) {
                console.error(`Failed to send batch WhatsApp notification for RMA ${existingRequest.rmaCode}:`, error);
            }
        }
    }

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);

    return true;
}
/**
 * Bulk updates PDFs for all other service requests belonging to a specific contact.
 */
export async function bulkUpdatePdfsForContact(contactId: string, firmId: string, currentServiceId: string): Promise<number> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId) });
    if (!firmDetails || !contactDetails) throw new Error("Could not find firm or contact details.");

    const otherRequests = await serviceRequestCollection.find({
        contactId: new ObjectId(contactId),
        _id: { $ne: new ObjectId(currentServiceId) }
    }).toArray();

    const updatePromises = otherRequests.map(async (req) => {
        const updatePayload: { rmaSlipUrl?: string; finalChallanUrl?: string | null } = {};

        const newRmaSlipUrl = await regeneratePdfsForRequest(req, db, firmDetails, contactDetails, false);
        if (newRmaSlipUrl) {
            updatePayload.rmaSlipUrl = newRmaSlipUrl;
        }

        const terminalStatuses = ["closed", "rejected_for_service", "same_day_replacement"];
        if (terminalStatuses.includes(req.status)) {
            const newChallanUrl = await regeneratePdfsForRequest(req, db, firmDetails, contactDetails, true);
            if (newChallanUrl) {
                updatePayload.finalChallanUrl = newChallanUrl;
            }
        }

        if (Object.keys(updatePayload).length > 0) {
            return serviceRequestCollection.updateOne({ _id: req._id }, { $set: updatePayload });
        }
    });

    await Promise.all(updatePromises.filter(p => p));
    return otherRequests.length;
}


// This is the shared, robust aggregation pipeline logic
const buildFullServiceRequestPipeline = (matchStage: Record<string, any>) => [
    matchStage,
    { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
    { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'createdByUserId', foreignField: '_id', as: 'creatorDetails' } },
    { $unwind: { path: "$creatorDetails", preserveNullAndEmptyArrays: true } },
    { $addFields: { id: { $toString: '$_id' } } },
    // Populate firm status updates
    { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'statusUpdates.updatedByUserId', foreignField: '_id', as: 'updaterDetails' } },
    { $unwind: { path: "$updaterDetails", preserveNullAndEmptyArrays: true } },
    {
        $group: {
            _id: '$_id',
            doc: { $first: '$$ROOT' },
            requesterInfo: { $first: '$requesterInfo' },
            creatorDetails: { $first: '$creatorDetails' },
            statusUpdates: {
                $push: {
                    $cond: [
                        { $ifNull: ['$statusUpdates', false] },
                        {
                            _id: '$statusUpdates._id',
                            status: '$statusUpdates.status',
                            updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: '$updaterDetails.name',
                            details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt', // Include edit info
                            editedByUserId: '$statusUpdates.editedByUserId'
                        },
                        "$$REMOVE"
                    ]
                }
            }
        }
    },
     // --- Populate editedBy name for statusUpdates ---
    { $unwind: { path: "$statusUpdates", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'statusUpdates.editedByUserId', foreignField: '_id', as: 'editorDetails' } },
    { $unwind: { path: "$editorDetails", preserveNullAndEmptyArrays: true } },
    {
        $group: {
            _id: '$_id',
            doc: { $first: '$doc' },
            requesterInfo: { $first: '$requesterInfo' },
            creatorDetails: { $first: '$creatorDetails' },
            statusUpdates: {
                $push: {
                    $cond: [
                        { $ifNull: ['$statusUpdates', false] },
                        {
                            id: { $toString: '$statusUpdates._id' },
                            status: '$statusUpdates.status',
                            updatedAt: '$statusUpdates.updatedAt',
                            updatedBy: '$statusUpdates.updatedBy',
                            details: '$statusUpdates.details',
                            editedAt: '$statusUpdates.editedAt',
                            editedBy: { $ifNull: ['$editorDetails.name', null] }
                        },
                        "$$REMOVE"
                    ]
                }
            }
        }
    },
    // Populate service center status updates
    { $unwind: { path: "$doc.serviceCenterStatusUpdates", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'users', localField: 'doc.serviceCenterStatusUpdates.updatedByUserId', foreignField: '_id', as: 'scUpdaterDetails' } },
    { $unwind: { path: "$scUpdaterDetails", preserveNullAndEmptyArrays: true } },
    {
        $group: {
            _id: '$_id',
            doc: { $first: '$doc' },
            requesterInfo: { $first: '$requesterInfo' },
            creatorDetails: { $first: '$creatorDetails' },
            statusUpdates: { $first: '$statusUpdates' },
            serviceCenterStatusUpdates: {
                $push: {
                    $cond: [
                        { $ifNull: ['$doc.serviceCenterStatusUpdates', false] },
                        {
                            _id: '$doc.serviceCenterStatusUpdates._id',
                            status: '$doc.serviceCenterStatusUpdates.status',
                            updatedAt: '$doc.serviceCenterStatusUpdates.updatedAt',
                            updatedBy: '$scUpdaterDetails.name',
                            details: '$doc.serviceCenterStatusUpdates.details',
                        },
                        "$$REMOVE"
                    ]
                }
            },
            // --- FIX: Carry forward the servicedProducts from the doc ---
            servicedProducts: { $first: '$doc.servicedProducts' } 
        }
    },
    // --- FIX: This block is removed as it was causing the read-bug by re-joining product info ---
    // { $unwind: { path: "$doc.servicedProducts", preserveNullAndEmptyArrays: true } },
    // { $lookup: { from: 'products', localField: 'doc.servicedProducts.productId', foreignField: '_id', as: 'productInfo' } },
    // { $unwind: { path: "$productInfo", preserveNullAndEmptyArrays: true } },
    // { $lookup: { from: 'companies', localField: 'productInfo.companyId', foreignField: '_id', as: 'companyInfo' } },
    // { $unwind: { path: "$companyInfo", preserveNullAndEmptyArrays: true } },
    // {
    //     $group: {
    //         _id: '$_id',
    //         doc: { $first: '$doc' },
    //         requesterInfo: { $first: '$requesterInfo' },
    //         creatorDetails: { $first: '$creatorDetails' },
    //         statusUpdates: { $first: '$statusUpdates' },
    //         serviceCenterStatusUpdates: { $first: '$serviceCenterStatusUpdates' },
    //         servicedProducts: {
    //             $push: {
    //                 $cond: [
    //                     { $ifNull: ['$doc.servicedProducts', false] },
    //                     {
    //                         productId: '$doc.servicedProducts.productId',
    //                         productName: '$productInfo.name',
    //                         model: '$productInfo.modelNo',
    //                         companyId: '$companyInfo._id',
    //                         companyName: '$companyInfo.name',
    //                         quantity: '$doc.servicedProducts.quantity',
    //                         items: '$doc.servicedProducts.items'
    //                     },
    //                     "$$REMOVE"
    //                 ]
    //             }
    //         }
    //     }
    // },
    // --- End of removed block ---

    // Final Projection
    {
        $project: {
            _id: 0,
            id: { $toString: '$_id' },
            rmaCode: '$doc.rmaCode',
            requesterInfo: 1,
            servicedProducts: {
                $map: {
                    input: "$servicedProducts", // This now reads the field from the previous stage
                    as: "p",
                    in: {
                        productId: { $toString: '$$p.productId' },
                        productName: '$$p.productName', // Reads from the stored document
                        modelNo: '$$p.modelNo', // <-- FIX: Reads the correct, migrated field
                        companyId: { $toString: '$$p.companyId' },
                        companyName: '$$p.companyName', // Reads from the stored document
                        quantity: '$$p.quantity',
                        items: {
                            $map: {
                                input: '$$p.items',
                                as: "i",
                                in: {
                                    serialNumber: '$$i.serialNumber',
                                    problemDescription: '$$i.problemDescription',
                                    purchaseDate: '$$i.purchaseDate',
                                    inWarranty: '$$i.inWarranty',
                                    serviceCharge: '$$i.serviceCharge',
                                    status: '$$i.status',
                                    serviceCenterStatus: {
                                        $let: {
                                            vars: {
                                                itemUpdates: {
                                                    $filter: {
                                                        input: { $ifNull: ["$serviceCenterStatusUpdates", []] },
                                                        as: "update",
                                                        cond: { $eq: ["$$update.details.item", "$$i.serialNumber"] }
                                                    }
                                                }
                                            },
                                            in: { $arrayElemAt: ["$$itemUpdates.status", -1] }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            billReferenceNo: '$doc.billReferenceNo',
            billImage: '$doc.billImageUrl',
            status: '$doc.status',
            statusUpdates: '$statusUpdates', // Already formatted in previous group stage
            serviceCenterStatusUpdates: {
                $map: {
                    input: '$serviceCenterStatusUpdates', as: 'update', in: {
                        id: { $toString: '$$update._id' },
                        status: '$$update.status',
                        updatedAt: '$$update.updatedAt',
                        updatedBy: '$$update.updatedBy',
                        details: '$$update.details'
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
];


/**
 * Fetches all service requests for a given firm with detailed joins.
 * @param firmId - The ID of the firm.
 */
export async function getServiceRequestsByFirm(firmId: string) {
    const { db } = await connectToDatabase();
    const matchStage = { $match: { firmId: new ObjectId(firmId) } };
    const pipeline = buildFullServiceRequestPipeline(matchStage);
    const requests = await db.collection('serviceRequests').aggregate(pipeline).toArray();
    return requests;
}

export async function getServiceRequestById(serviceId: string, firmId: string): Promise<any | null> {
    const { db } = await connectToDatabase();
    const matchStage = { $match: { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) } };
    const pipeline = buildFullServiceRequestPipeline(matchStage);
    const requests = await db.collection('serviceRequests').aggregate(pipeline).toArray();
    return requests.length > 0 ? requests[0] : null;
}
/**
 * Updates the informational details of a service request and regenerates the RMA slip.
 */
export async function updateServiceRequestInfo(
    serviceId: string, firmId: string, userId: string, updateData: any
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) throw new Error("Service request not found or access denied.");

    const { contactId, servicedProducts, billReferenceNo, overallServiceCharge } = updateData;

    const updateTime = new Date(); // Use a single timestamp

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: "informationUpdated",
        updatedAt: updateTime, // Use consistent time
        updatedByUserId: new ObjectId(userId),
        details: { changes: "Service request details were updated." }, // Simplified log
    };

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: new ObjectId(contactId) });
    const userDetails = await db.collection('users').findOne({ _id: existingRequest.createdByUserId });

    if (!firmDetails || !contactDetails || !userDetails) {
        throw new Error("Could not find firm, contact, or user details for PDF regeneration.");
    }

    const newRmaSlipUrl = await generateRmaSlip(
        db,
        firmDetails,
        contactDetails,
        { ...existingRequest, servicedProducts, overallServiceCharge },
        userDetails.name
    );

    const updateOperation = {
        $set: {
            contactId: new ObjectId(contactId),
            billReferenceNo,
            overallServiceCharge: Number(overallServiceCharge) || 0,
            servicedProducts: servicedProducts.map((product: ServicedProduct) => ({
                ...product,
                productId: new ObjectId(product.productId),
                companyId: new ObjectId(product.companyId),
                items: product.items.map(item => ({...item, purchaseDate: item.purchaseDate ? new Date(item.purchaseDate) : null}))
            })),
            rmaSlipUrl: newRmaSlipUrl,
            updatedAt: updateTime, // Update main doc time
        },
        $push: { statusUpdates: newLogEntry }
    };

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);

    if (contactDetails.phone && newRmaSlipUrl) {
        try {
            await sendWhatsAppMessage({
                templateName: "service_request_info_update_rma",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "header", parameters: [{ type: "document", document: { link: newRmaSlipUrl } }] },
                    {
                        type: "body", parameters: [
                            { type: "text", text: contactDetails.name },
                            { type: "text", text: existingRequest.rmaCode }
                        ]
                    }
                ]
            });
        } catch (notificationError) {
             console.error(`Failed to send info update notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
        }
    }

    return true;
}

/**
 * Edits the details of a specific status update within a service request.
 */
export async function editStatusUpdateDetails(
    serviceId: string,
    statusUpdateId: string,
    firmId: string,
    userId: string,
    newDetails: Record<string, any>
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const updateOperation: any = {
        $set: {
            "statusUpdates.$.details": newDetails,
            "statusUpdates.$.editedAt": new Date(),
            "statusUpdates.$.editedByUserId": new ObjectId(userId),
        }
    };

    const result = await serviceRequestCollection.updateOne(
        {
            _id: new ObjectId(serviceId),
            firmId: new ObjectId(firmId),
            "statusUpdates._id": new ObjectId(statusUpdateId)
        },
        updateOperation
    );

    if (result.matchedCount === 0) {
        throw new Error("Service request or status update not found.");
    }

    return true;
}

/**
 * Regenerates the RMA slip and/or delivery challan for a given service request.
 */
export async function regeneratePdfs(serviceId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) });
    if (!request) throw new Error("Service request not found.");

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: request.contactId });
    const creatorDetails = await db.collection('users').findOne({ _id: request.createdByUserId });

    if (!firmDetails || !contactDetails || !creatorDetails) {
        throw new Error("Could not find all necessary details for PDF regeneration.");
    }

    const newRmaSlipUrl = await generateRmaSlip(db, firmDetails, contactDetails, request, creatorDetails.name);

    let newFinalChallanUrl = request.finalChallanUrl;
    const terminalStatuses = ["closed", "rejected_for_service", "same_day_replacement"];
    const itemsWithTerminalStatus = request.servicedProducts.flatMap(p => p.items).filter(i => terminalStatuses.includes(i.status));

    if (itemsWithTerminalStatus.length > 0) {
        const lastUpdate = request.statusUpdates.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
        if (lastUpdate) {
            const updaterDetails = await db.collection('users').findOne({ _id: lastUpdate.updatedByUserId });
            newFinalChallanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, request, updaterDetails?.name || 'N/A', itemsWithTerminalStatus.map(i => i.serialNumber));
        }
    }

    await serviceRequestCollection.updateOne(
        { _id: new ObjectId(serviceId) },
        { $set: { rmaSlipUrl: newRmaSlipUrl, finalChallanUrl: newFinalChallanUrl } }
    );

    return true;
}

export async function regenerateDeliveryChallanForTerminalItems(serviceId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const request = await serviceRequestCollection.findOne({ _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) });
    if (!request) throw new Error("Service request not found.");

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: request.contactId });
    const creatorDetails = await db.collection('users').findOne({ _id: request.createdByUserId });

    if (!firmDetails || !contactDetails || !creatorDetails) {
        throw new Error("Could not find all necessary details for PDF regeneration.");
    }

    const terminalStatuses = ["closed", "rejected_for_service", "same_day_replacement"];
    const itemsWithTerminalStatus = request.servicedProducts.flatMap(p => p.items).filter(i => terminalStatuses.includes(i.status));

    if (itemsWithTerminalStatus.length > 0) {
        const lastUpdate = request.statusUpdates.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
        if (lastUpdate) {
            const updaterDetails = await db.collection('users').findOne({ _id: lastUpdate.updatedByUserId });
            const newFinalChallanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, request, updaterDetails?.name || 'N/A', itemsWithTerminalStatus.map(i => i.serialNumber));

            await serviceRequestCollection.updateOne(
                { _id: new ObjectId(serviceId) },
                { $set: { finalChallanUrl: newFinalChallanUrl } }
            );
            return true;
        }
    }

    return false;
}

/**
 * Soft deletes a service request by moving it to the deletedServiceRequests collection
 * and deletes associated files from MinIO.
 * @param serviceId - The ID of the service request to delete.
 * @param firmId - The ID of the firm for authorization.
 * @param userId - The ID of the user performing the deletion.
 */
export async function deleteServiceRequest(serviceId: string, firmId: string, userId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');
    const deletedServiceRequestCollection = db.collection('deletedServiceRequests');
    const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });

    const requestToDelete = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });

    if (!requestToDelete) {
        throw new Error("Service request not found or you do not have permission to delete it.");
    }

    if (requestToDelete.rmaSlipUrl) {
        await deletePdfFromMinio('slips', requestToDelete.rmaCode);
    }
    if (requestToDelete.finalChallanUrl) {
        await deletePdfFromMinio('delivery-challans', requestToDelete.rmaCode);
    }

    const deletedLog = {
        ...requestToDelete,
        deletedAt: new Date(),
        deletedBy: userDetails?.name || 'Unknown User'
    };

    await deletedServiceRequestCollection.insertOne(deletedLog);
    await serviceRequestCollection.deleteOne({ _id: new ObjectId(serviceId) });

    return true;
}

/**
 * Fetches all deleted service requests for a given firm.
 * @param firmId - The ID of the firm.
 */
export async function getDeletedServiceRequestsByFirm(firmId: string) {
    const { db } = await connectToDatabase();
    const deletedRequests = await db.collection('deletedServiceRequests').aggregate([
        { $match: { firmId: new ObjectId(firmId) } },
        { $sort: { deletedAt: -1 } },
        { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
        { $unwind: "$requesterInfo" },
        {
            $project: {
                _id: 0,
                id: { $toString: '$_id' },
                rmaCode: 1,
                requesterName: '$requesterInfo.name',
                deletedAt: 1,
                deletedBy: 1
            }
        }
    ]).toArray();
    return deletedRequests;
}

// --- MODIFIED FUNCTION ---
export async function resendWhatsAppNotification(
    serviceId: string,
    firmId: string,
    userId: string // ID of the user triggering the resend
): Promise<boolean> {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) {
        throw new Error("Service request not found or access denied.");
    }

    const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    if (!firmDetails || !contactDetails) {
        throw new Error("Could not find firm or contact details.");
    }

    if (!contactDetails.phone) {
        throw new Error("Requester does not have a phone number.");
    }

    // --- NEW LOGIC: Identify updates from the last action ---
    const lastUpdateTime = existingRequest.updatedAt;
    const lastUpdates = existingRequest.statusUpdates.filter(
        upd => upd.updatedAt.getTime() === lastUpdateTime.getTime()
    );

    if (lastUpdates.length === 0) {
        // Fallback: If no match (shouldn't happen often), find the absolute latest update
        const sortedUpdates = [...existingRequest.statusUpdates].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        if (sortedUpdates.length > 0) {
            lastUpdates.push(sortedUpdates[0]);
        } else {
             throw new Error("No status updates found for this request.");
        }
    }
    // --- END NEW LOGIC ---

    const firstOfLastUpdates = lastUpdates[0]; // Use the first update to determine the general type

    try {
        // Check if the last action was a batch item status update
        const isBatchItemUpdate = lastUpdates.length > 1 &&
                                  lastUpdates.every(upd => upd.details.item &&
                                  upd.status !== 'in_for_service' &&
                                  upd.status !== 'informationUpdated');

        if (isBatchItemUpdate) {
            // --- NEW LOGIC: Handle batch item update resend ---
            const statusTexts = lastUpdates.map(update => {
                const serialNumber = update.details.item;
                const productForItem = existingRequest.servicedProducts.find(p => p.items.some(i => i.serialNumber === serialNumber));
                if (productForItem) {
                    const statusLabel = update.status.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
                    return `- ${productForItem.productName} (${serialNumber}): *${statusLabel}*`;
                }
                return null;
            }).filter((text): text is string => text !== null);

            if (statusTexts.length > 0) {
                const combinedStatusText = statusTexts.join(', ');
                await sendWhatsAppMessage({
                    templateName: "service_request_item_update",
                    language: "en",
                    phoneNumber: contactDetails.phone,
                    customer_name: contactDetails.name,
                    components: [
                        {
                            type: "body",
                            parameters: [
                                { type: "text", text: contactDetails.name },
                                { type: "text", text: existingRequest.rmaCode },
                                { type: "text", text: combinedStatusText }
                            ]
                        }
                    ]
                });
            } else {
                throw new Error("Could not construct batch item update message details.");
            }
            // --- END NEW LOGIC ---

        } else if (firstOfLastUpdates.status === 'in_for_service' && existingRequest.rmaSlipUrl) {
            // Initial creation message (could be triggered by info update if it's the very first action)
            await sendWhatsAppMessage({
                templateName: "rma_generation",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "header", parameters: [{ type: "document", document: { link: existingRequest.rmaSlipUrl } }] },
                    {
                        type: "body", parameters: [
                            { type: "text", text: contactDetails.name },
                            { type: "text", text: firmDetails.name },
                            { type: "text", text: existingRequest.rmaCode }
                        ]
                    }
                ]
            });
        } else if (firstOfLastUpdates.status === 'informationUpdated' && existingRequest.rmaSlipUrl) {
             // Info updated message
            await sendWhatsAppMessage({
                templateName: "service_request_info_update_rma",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "header", parameters: [{ type: "document", document: { link: existingRequest.rmaSlipUrl } }] },
                    {
                        type: "body", parameters: [
                            { type: "text", text: contactDetails.name },
                            { type: "text", text: existingRequest.rmaCode }
                        ]
                    }
                ]
            });
        } else if (["closed", "same_day_replacement", "rejected_for_service"].includes(firstOfLastUpdates.status) && existingRequest.finalChallanUrl) {
             // Delivery/Closure message
            await sendWhatsAppMessage({
                templateName: "delivery",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "header", parameters: [{ type: "document", document: { link: existingRequest.finalChallanUrl } }] },
                    {
                        type: "body", parameters: [
                            { type: "text", text: contactDetails.name },
                            { type: "text", text: existingRequest.rmaCode }
                        ]
                    }
                ]
            });
        } else if (firstOfLastUpdates.details.item && firstOfLastUpdates.status !== 'in_for_service' && firstOfLastUpdates.status !== 'informationUpdated') {
            // Single item status update message
            const serialNumber = firstOfLastUpdates.details.item;
            const productForItem = existingRequest.servicedProducts.find(p => p.items.some(i => i.serialNumber === serialNumber));

            if (productForItem) {
                 const statusLabel = firstOfLastUpdates.status.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
                 const statusText = `- ${productForItem.productName} (${serialNumber}): *${statusLabel}*`;

                 await sendWhatsAppMessage({
                     templateName: "service_request_item_update",
                     language: "en",
                     phoneNumber: contactDetails.phone,
                     customer_name: contactDetails.name,
                     components: [
                         {
                             type: "body", parameters: [
                                 { type: "text", text: contactDetails.name },
                                 { type: "text", text: existingRequest.rmaCode },
                                 { type: "text", text: statusText }
                             ]
                         }
                     ]
                 });
             } else {
                 throw new Error("Could not find product details for the latest item update.");
             }
        } else {
             // Fallback if none of the specific conditions match (e.g., unexpected status)
             throw new Error(`Cannot determine appropriate notification to resend for the last update action (status: ${firstOfLastUpdates.status}).`);
        }
        return true;
    } catch (notificationError) {
         console.error(`Failed to resend WhatsApp notification for RMA ${existingRequest.rmaCode}. Error:`, notificationError);
         if (notificationError instanceof Error) {
             throw notificationError; // Re-throw the specific error
         }
         throw new Error("Failed to send WhatsApp notification due to an unexpected error.");
    }
}