import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { type ServiceRequest, type ServiceStatus, type StatusUpdate, type ServicedProduct } from "@/lib/models/serviceRequest.model";
import { generateRmaSlip, generateDeliveryChallan, regeneratePdfsForRequest } from "@/lib/pdf-utils";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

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
                serviceCharge: item.serviceCharge || 0,
            })),
        })),
        statusUpdates: [{
            _id: new ObjectId(),
            status: 'in_for_service',
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(userId),
            details: { notes: 'Service request created.' }
        }],
    };
    
    const rmaSlipUrl = await generateRmaSlip(db, firmDetails, contactDetails, newServiceRequest, userDetails.name);

    const finalRequestDoc = { ...newServiceRequest, rmaSlipUrl };
    const result = await db.collection('serviceRequests').insertOne(finalRequestDoc as any);

    try {
        if (contactDetails.phone && rmaSlipUrl) {
            await sendWhatsAppMessage({
                templateName: "rma_generation",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "header", parameters: [{ type: "document", document: { link: rmaSlipUrl } }] },
                    { type: "body", parameters: [
                        { type: "text", text: contactDetails.name },
                        { type: "text", text: firmDetails.name },
                        { type: "text", text: rmaCode }
                    ]}
                ]
            });
        }
    } catch (notificationError) {
        console.error(`Failed to send WhatsApp notification for RMA ${rmaCode}, but the service request was created successfully. Error:`, notificationError);
    }

    return { ...finalRequestDoc, _id: result.insertedId };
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
        // --- FIX: Initialize an empty payload and only add properties if a URL is generated ---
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

        // Only run the update operation if there is something to update
        if (Object.keys(updatePayload).length > 0) {
            return serviceRequestCollection.updateOne({ _id: req._id }, { $set: updatePayload });
        }
    });

    // Filter out any undefined promises before running Promise.all
    await Promise.all(updatePromises.filter(p => p));
    return otherRequests.length;
}


/**
 * Fetches all service requests for a given firm with detailed joins.
 * @param firmId - The ID of the firm.
 */
export async function getServiceRequestsByFirm(firmId: string) {
    const { db } = await connectToDatabase();
    const requests = await db.collection('serviceRequests').aggregate([
        { $match: { firmId: new ObjectId(firmId) } },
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
    return requests;
}


export async function getServiceRequestById(serviceId: string, firmId: string): Promise<any | null> {
    const { db } = await connectToDatabase();
    const requests = await db.collection('serviceRequests').aggregate([
        { $match: { _id: new ObjectId(serviceId), firmId: new ObjectId(firmId) } },
        { $limit: 1 },
        // The rest of the pipeline is identical to getServiceRequestsByFirm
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
                servicedProducts: { $filter: { input: "$servicedProducts", as: "item", cond: { $ne: ["$$item", null] } } },
                billReferenceNo: '$doc.billReferenceNo',
                billImage: '$doc.billImageUrl',
                status: '$doc.status',
                statusUpdates: { $map: { input: '$statusUpdates', as: 'update', in: { id: { $toString: '$$update._id' }, status: '$$update.status', updatedAt: '$$update.updatedAt', updatedBy: '$$update.updatedBy', details: '$$update.details', editedAt: '$$update.editedAt', editedBy: '$$update.editedBy' } } },
                createdBy: { $ifNull: ['$creatorDetails.name', 'Unknown'] },
                createdAt: '$doc.createdAt',
                updatedAt: '$doc.updatedAt',
                overallServiceCharge: { $ifNull: ['$doc.overallServiceCharge', 0] },
                rmaSlipUrl: '$doc.rmaSlipUrl',
                finalChallanUrl: '$doc.finalChallanUrl'
            }
        }
    ]).toArray();
    
    return requests.length > 0 ? requests[0] : null;
}

/**
 * Updates the status of a service request, generates documents, and sends notifications.
 */
export async function updateServiceRequestStatus(
    serviceId: string, firmId: string, userId: string, newStatus: ServiceStatus, details: Record<string, any>
) {
    const { db } = await connectToDatabase();
    const serviceRequestCollection = db.collection<ServiceRequest>('serviceRequests');

    const existingRequest = await serviceRequestCollection.findOne({
        _id: new ObjectId(serviceId),
        firmId: new ObjectId(firmId)
    });
    if (!existingRequest) throw new Error("Service request not found or access denied.");

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: newStatus,
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(userId),
        details: { ...details, from: existingRequest.status, to: newStatus },
    };

    const updateOperation: any = {
        $set: { status: newStatus, updatedAt: new Date() },
        $push: { statusUpdates: newLogEntry }
    };
    
    const contactDetails = await db.collection('contacts').findOne({ _id: existingRequest.contactId });

    const terminalStatuses: ServiceStatus[] = ["closed", "same_day_replacement", "rejected_for_service"];
    if (terminalStatuses.includes(newStatus)) {
        const firmDetails = await db.collection('firms').findOne({ _id: new ObjectId(firmId) });
        const userDetails = await db.collection('users').findOne({ _id: new ObjectId(userId) });
        
        if (firmDetails && contactDetails && userDetails) {
            const challanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, { ...existingRequest, status: newStatus, statusUpdates: [...existingRequest.statusUpdates, newLogEntry] }, userDetails.name);
            updateOperation.$set.finalChallanUrl = challanUrl;
            
            if(challanUrl) {
                await sendWhatsAppMessage({
                    templateName: "delivery",
                    language: "en",
                    phoneNumber: contactDetails.phone,
                    customer_name: contactDetails.name,
                    components: [
                        { type: "header", parameters: [{ type: "document", document: { link: challanUrl } }] },
                        { type: "body", parameters: [
                            { type: "text", text: contactDetails.name },
                            { type: "text", text: existingRequest.rmaCode }
                        ]}
                    ]
                });
            }
        }
    } else {
        if (contactDetails && contactDetails.phone) {
            await sendWhatsAppMessage({
                templateName: "service_request_update",
                language: "en",
                phoneNumber: contactDetails.phone,
                customer_name: contactDetails.name,
                components: [
                    { type: "body", parameters: [
                        { type: "text", text: contactDetails.name },
                        { type: "text", text: existingRequest.rmaCode },
                        { type: "text", text: newStatus.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) }
                    ]}
                ]
            });
        }
    }

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);
    return true;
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

    const newLogEntry: StatusUpdate = {
        _id: new ObjectId(),
        status: "informationUpdated",
        updatedAt: new Date(),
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
            servicedProducts: servicedProducts.map((p: ServicedProduct) => ({
                ...p,
                productId: new ObjectId(p.productId),
                companyId: new ObjectId(p.companyId),
            })),
            rmaSlipUrl: newRmaSlipUrl,
            updatedAt: new Date(),
        },
        $push: { statusUpdates: newLogEntry }
    };

    await serviceRequestCollection.updateOne({ _id: new ObjectId(serviceId) }, updateOperation);
    
    if (contactDetails.phone && newRmaSlipUrl) {
        await sendWhatsAppMessage({
            templateName: "service_request_info_update_rma",
            language: "en",
            phoneNumber: contactDetails.phone,
            customer_name: contactDetails.name,
            components: [
                { type: "header", parameters: [{ type: "document", document: { link: newRmaSlipUrl } }] },
                { type: "body", parameters: [
                    { type: "text", text: contactDetails.name },
                    { type: "text", text: existingRequest.rmaCode }
                ]}
            ]
        });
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
    if (terminalStatuses.includes(request.status)) {
        const lastUpdate = request.statusUpdates.find(upd => upd.status === request.status);
        if (lastUpdate) {
            const updaterDetails = await db.collection('users').findOne({ _id: lastUpdate.updatedByUserId });
            newFinalChallanUrl = await generateDeliveryChallan(db, firmDetails, contactDetails, request, updaterDetails?.name || 'N/A');
        }
    }
    
    await serviceRequestCollection.updateOne(
        { _id: new ObjectId(serviceId) },
        { $set: { rmaSlipUrl: newRmaSlipUrl, finalChallanUrl: newFinalChallanUrl } }
    );
    
    return true;
}

