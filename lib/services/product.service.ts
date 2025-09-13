import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { type Product } from "@/lib/models/product.model";
// import { canAddResource } from "./subscription.service"; // For future subscription checks

/**
 * Fetches all products for a given firm, joining company details.
 * @param firmId - The ID of the firm.
 * @returns A list of products with their company names.
 */
export async function getProductsByFirm(firmId: string) {
    const { db } = await connectToDatabase();
    const products = await db.collection('products').aggregate([
      { $match: { firmId: new ObjectId(firmId) } },
      { $lookup: { from: 'companies', localField: 'companyId', foreignField: '_id', as: 'companyDetails' } },
      { $unwind: { path: "$companyDetails", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          id: { $toString: '$_id' },
          name: 1,
          model: '$modelNo',
          category: 1,
          companyId: { $ifNull: [{ $toString: '$companyId' }, null] },
          companyName: { $ifNull: ['$companyDetails.name', 'N/A'] },
          firmId: { $toString: '$firmId' },
          warranty: 1,
          serviceCharge: { $ifNull: ['$serviceCharge', 0] },
        }
      }
    ]).toArray();
    return products;
}

/**
 * Creates a new product for a firm.
 * @param productData - The data for the new product.
 * @param firmId - The ID of the firm creating the product.
 * @returns The newly created product document.
 */
export async function createProduct(productData: any, firmId: string) {
    // // Example of a future subscription check
    // const canAdd = await canAddResource(firmId, 'product');
    // if (!canAdd) {
    //     throw new Error("You have reached the maximum number of products for your plan. Please upgrade.");
    // }
    
    const { db } = await connectToDatabase();
    const { name, modelNo, category, companyId, warranty, serviceCharge } = productData;

    if (!name || !modelNo || !category || !companyId) {
        throw new Error("Name, model, category, and company are required.");
    }

    const company = await db.collection('companies').findOne({ _id: new ObjectId(companyId) });
    if (!company) {
        throw new Error("The selected company does not exist.");
    }
    
    const newProduct = {
      name,
      modelNo,
      category,
      warranty: Number(warranty) || 0,
      serviceCharge: Number(serviceCharge) || 0,
      companyId: new ObjectId(companyId),
      firmId: new ObjectId(firmId),
      createdAt: new Date(),
    };

    const result = await db.collection('products').insertOne(newProduct as any);
    return { id: result.insertedId.toString(), ...newProduct };
}

/**
 * Updates an existing product's details.
 * @param productId - The ID of the product to update.
 * @param firmId - The ID of the firm for security verification.
 * @param updateData - The new data for the product.
 * @returns True if the update was successful.
 */
export async function updateProduct(productId: string, firmId: string, updateData: any) {
    const { db } = await connectToDatabase();
    const { name, modelNo, category, warranty, companyId, serviceCharge } = updateData;

    if (!name || !modelNo || !category || !companyId) {
        throw new Error("Product name, model, category, and company are required.");
    }

    const company = await db.collection('companies').findOne({ _id: new ObjectId(companyId) });
    if (!company) {
        throw new Error("The selected company does not exist.");
    }
        
    const productUpdatePayload = {
        name,
        modelNo,
        category,
        warranty: Number(warranty) || 0,
        serviceCharge: Number(serviceCharge) || 0,
        companyId: new ObjectId(companyId),
    };

    const result = await db.collection("products").updateOne(
        { _id: new ObjectId(productId), firmId: new ObjectId(firmId) },
        { $set: productUpdatePayload }
    );

    if (result.matchedCount === 0) {
        throw new Error("Product not found or access denied.");
    }
    return true;
}

