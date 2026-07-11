// lib/services/replacementStock.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { ReplacementStockItem, ReplacementStockItemDisplay, ReplacementStockStatus } from "@/lib/models/replacementStock.model";
import { Product } from "@/lib/models/product.model";
import { User } from "@/lib/models/user.model";
import { ServiceRequest } from "@/lib/models/serviceRequest.model";

/**
 * Adds one or more replacement stock items for a specific product.
 * @param firmId - ID of the firm.
 * @param userId - ID of the user adding the stock.
 * @param productId - ID of the product.
 * @param serialNumbers - Array of unique serial numbers to add.
 * @returns The number of items successfully added.
 * @throws Error if product not found or serial numbers already exist.
 */
export async function addReplacementStockItems(
    firmId: string,
    userId: string,
    productId: string,
    serialNumbers: string[]
): Promise<number> {
    if (!serialNumbers || serialNumbers.length === 0) {
        throw new Error("At least one serial number is required.");
    }
    const uniqueSerialNumbers = [...new Set(serialNumbers.map(sn => sn.trim()).filter(sn => sn))];
    if (uniqueSerialNumbers.length === 0) {
        throw new Error("Valid serial numbers must be provided.");
    }

    const { db } = await connectToDatabase();
    const productsCollection = db.collection<Product>('products');
    const companiesCollection = db.collection('companies');
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const product = await productsCollection.findOne({
        _id: new ObjectId(productId),
        firmId: new ObjectId(firmId)
    });
    if (!product) {
        throw new Error("Product not found or does not belong to this firm.");
    }
    const company = await companiesCollection.findOne({ _id: product.companyId });

    // Check if any serial numbers already exist for this firm
    const existingItems = await stockCollection.find({
        firmId: new ObjectId(firmId),
        serialNumber: { $in: uniqueSerialNumbers }
    }).toArray();

    if (existingItems.length > 0) {
        const existingSerials = existingItems.map(item => item.serialNumber);
        throw new Error(`Serial number(s) already exist in stock: ${existingSerials.join(', ')}`);
    }

    const itemsToAdd: Omit<ReplacementStockItem, '_id'>[] = uniqueSerialNumbers.map(serial => ({
        firmId: new ObjectId(firmId),
        productId: product._id,
        productName: product.name,
        modelNo: product.modelNo,
        companyName: company?.name || 'Unknown Company',
        serialNumber: serial,
        status: 'available',
        addedAt: new Date(),
        addedByUserId: new ObjectId(userId),
    }));

    const result = await stockCollection.insertMany(itemsToAdd as any[]);

    return result.insertedCount;
}

export async function addReturnedItemToReplacementStock(params: {
    firmId: string;
    userId: string;
    productId: string;
    productName: string;
    modelNo: string;
    companyName: string;
    serialNumber: string;
    serviceRequestId?: string;
    originalSerialNumber?: string;
}): Promise<ReplacementStockItem> {
    const {
        firmId,
        userId,
        productId,
        productName,
        modelNo,
        companyName,
        serialNumber,
        serviceRequestId,
        originalSerialNumber
    } = params;

    const cleanedSerial = serialNumber.trim();
    if (!cleanedSerial) {
        throw new Error("A serial number is required to move the returned item into replacement stock.");
    }

    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const existingItem = await stockCollection.findOne({
        firmId: new ObjectId(firmId),
        serialNumber: cleanedSerial
    });

    if (existingItem) {
        throw new Error(`Serial number ${cleanedSerial} already exists in replacement stock.`);
    }

    const stockItem: Omit<ReplacementStockItem, '_id'> = {
        firmId: new ObjectId(firmId),
        productId: new ObjectId(productId),
        productName,
        modelNo,
        companyName,
        serialNumber: cleanedSerial,
        status: 'available',
        addedAt: new Date(),
        addedByUserId: new ObjectId(userId),
        serviceRequestId: serviceRequestId ? new ObjectId(serviceRequestId) : null,
        originalSerialNumber: originalSerialNumber || null,
    };

    const result = await stockCollection.insertOne(stockItem as any);
    return { ...stockItem, _id: result.insertedId };
}

/**
 * Retrieves available replacement stock items for a firm, optionally filtered by product.
 * @param firmId - ID of the firm.
 * @param productId - Optional ID of the product to filter by.
 * @returns Array of available replacement stock items with populated user names.
 */
export async function getAvailableReplacementStock(
    firmId: string,
    productId?: string
): Promise<ReplacementStockItemDisplay[]> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const matchStage: any = {
        firmId: new ObjectId(firmId),
        status: 'available'
    };
    if (productId) {
        matchStage.productId = new ObjectId(productId);
    }

    const pipeline = [
        { $match: matchStage },
        { $sort: { productName: 1, serialNumber: 1 } },
        {
            $lookup: {
                from: 'users',
                localField: 'addedByUserId',
                foreignField: '_id',
                as: 'adderInfo'
            }
        },
        { $unwind: { path: '$adderInfo', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 0,
                id: { $toString: '$_id' },
                productName: 1,
                modelNo: 1,
                companyName: 1,
                serialNumber: 1,
                status: 1,
                addedAt: { $dateToString: { format: "%Y-%m-%d %H:%M", date: "$addedAt" } },
                addedBy: { $ifNull: ['$adderInfo.name', 'Unknown'] },
            }
        }
    ];

    const items = await stockCollection.aggregate(pipeline).toArray();
    return items as ReplacementStockItemDisplay[];
}

/**
 * Marks a replacement stock item as 'used' and links it to a service request.
 * @param stockItemId - ID of the replacement stock item to use.
 * @param firmId - ID of the firm (for verification).
 * @param serviceRequestId - ID of the service request where it's being used.
 * @param originalSerialNumber - The serial number of the item being replaced.
 * @returns The updated stock item document, or null if not found/already used.
 */
export async function markReplacementStockAsUsed(
    stockItemId: string,
    firmId: string,
    serviceRequestId: string,
    originalSerialNumber: string
): Promise<ReplacementStockItem | null> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    // --- CORRECTION: Explicitly cast 'available' to ReplacementStockStatus ---
    const filter = {
        _id: new ObjectId(stockItemId),
        firmId: new ObjectId(firmId),
        status: 'available' as ReplacementStockStatus // <-- Type assertion added here
    };
    // --- END CORRECTION ---

    const update = {
        $set: {
            status: 'used' as ReplacementStockStatus,
            usedAt: new Date(),
            serviceRequestId: new ObjectId(serviceRequestId),
            originalSerialNumber: originalSerialNumber
        }
    };

    // Use findOneAndUpdate to get the updated document
    const result = await stockCollection.findOneAndUpdate(
        filter,
        update,
        { returnDocument: 'after' } // Return the document *after* the update
    );

    // findOneAndUpdate returns the document or null if not found/matched
    return result || null;
}


/**
 * Deletes a replacement stock item. Only available items can be deleted.
 * @param stockItemId - ID of the item to delete.
 * @param firmId - ID of the firm (for verification).
 * @returns True if deletion was successful.
 * @throws Error if item not found, not available, or deletion fails.
 */
export async function deleteReplacementStockItem(stockItemId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const itemToDelete = await stockCollection.findOne({
        _id: new ObjectId(stockItemId),
        firmId: new ObjectId(firmId)
    });

    if (!itemToDelete) {
        throw new Error("Replacement stock item not found or access denied.");
    }

    if (itemToDelete.status !== 'available') {
        throw new Error("Cannot delete a stock item that has already been used.");
    }

    const result = await stockCollection.deleteOne({ _id: new ObjectId(stockItemId) });

    if (result.deletedCount === 0) {
        throw new Error("Failed to delete the replacement stock item.");
    }

    return true;
}

/**
* Retrieves ALL replacement stock items for a firm (used in the main stock view).
* Includes populated user names and RMA code if used.
* @param firmId - ID of the firm.
* @returns Array of all replacement stock items.
*/
export async function getAllReplacementStockForFirm(firmId: string): Promise<ReplacementStockItemDisplay[]> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const pipeline = [
        { $match: { firmId: new ObjectId(firmId) } },
        { $sort: { status: 1, productName: 1, serialNumber: 1 } }, // Sort by status first
        {
            $lookup: { // Get adder name
                from: 'users',
                localField: 'addedByUserId',
                foreignField: '_id',
                as: 'adderInfo'
            }
        },
        { $unwind: { path: '$adderInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: { // Get RMA code if used
                from: 'serviceRequests',
                localField: 'serviceRequestId',
                foreignField: '_id',
                as: 'requestInfo'
            }
        },
        { $unwind: { path: '$requestInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: {
                from: 'directStockBills',
                localField: 'directStockBillId',
                foreignField: '_id',
                as: 'directBillInfo'
            }
        },
        { $unwind: { path: '$directBillInfo', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 0,
                id: { $toString: '$_id' },
                productName: 1,
                modelNo: 1,
                companyName: 1,
                serialNumber: 1,
                status: 1,
                addedAt: { $dateToString: { format: "%Y-%m-%d %H:%M", date: "$addedAt" } },
                addedBy: { $ifNull: ['$adderInfo.name', 'Unknown'] },
                usedAt: {
                    $cond: {
                        if: "$usedAt",
                        then: { $dateToString: { format: "%Y-%m-%d %H:%M", date: "$usedAt" } },
                        else: null
                    }
                },
                usedInRma: { $ifNull: ['$requestInfo.rmaCode', null] },
                usedInDirectBill: { $ifNull: ['$directBillInfo.billNumber', null] },
                directStockBillId: {
                    $cond: {
                        if: "$directStockBillId",
                        then: { $toString: "$directStockBillId" },
                        else: null
                    }
                },
                directBillInvoiceUrl: { $ifNull: ['$directBillInfo.invoiceUrl', null] },
                usedByCustomerName: 1,
                 originalSerialNumber: 1 // Include the original SN it replaced
            }
        }
    ];

    const items = await stockCollection.aggregate(pipeline).toArray();
    return items as ReplacementStockItemDisplay[];
}
