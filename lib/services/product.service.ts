import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { type Product } from "@/lib/models/product.model";
import { withLimitSlot } from "@/lib/entitlements/limits";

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
          modelNo: '$modelNo',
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
    const { db } = await connectToDatabase();
    const { name, modelNo, category, companyId, warranty, serviceCharge } = productData;

    if (!name || !modelNo || !category || !companyId) {
        throw new Error("Name, model, category, and company are required.");
    }

    const company = await db.collection('companies').findOne({ _id: new ObjectId(companyId), firmId: new ObjectId(firmId) });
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

    const result = await withLimitSlot(firmId, 'products', 1, () => db.collection('products').insertOne(newProduct as any));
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

    const company = await db.collection('companies').findOne({ _id: new ObjectId(companyId), firmId: new ObjectId(firmId) });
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

/**
 * Creates a new product, and if necessary, a new company in a single operation.
 * @param productData - The data for the new product.
 * @param companyData - The data for the company (can be an existing ID or new company details).
 * @param firmId - The ID of the firm creating the product.
 * @returns The newly created product document.
 */
export async function createProductWithCompany(productData: any, companyData: any, firmId: string) {
    const { db } = await connectToDatabase();

    // --- Validation ---
    if (!productData || !productData.name || !productData.modelNo || !productData.category || !productData.warranty || productData.serviceCharge === undefined) {
        throw new Error("Missing required product fields: name, modelNo, category, warranty, serviceCharge.");
    }
    if (!companyData || (!companyData.id && !companyData.name)) {
        throw new Error("Company information (either an ID or new company details) is required.");
    }

    let existingCompanyId: ObjectId | null = null;
    let newCompany: Record<string, unknown> | null = null;

    if (companyData.id) {
        // Use existing company
        existingCompanyId = new ObjectId(companyData.id);
        const existingCompany = await db.collection('companies').findOne({ _id: existingCompanyId, firmId: new ObjectId(firmId) });
        if (!existingCompany) {
            throw new Error("The selected company does not exist or does not belong to your firm.");
        }
    } else {
        // Create a new company
        if (!companyData.name || !companyData.email || !companyData.contact || !companyData.address) {
            throw new Error("Missing required fields for new company: name, email, contact, address.");
        }
        newCompany = {
            name: companyData.name,
            email: companyData.email,
            contact: companyData.contact,
            address: companyData.address,
            website: companyData.website || "",
            firmId: new ObjectId(firmId),
            createdAt: new Date(),
        };
    }

    // --- Create the product (and the company) inside one limit slot, so a refused product leaves no company behind ---
    const created = await withLimitSlot(firmId, 'products', 1, async () => {
        const finalCompanyId = existingCompanyId ?? (await db.collection('companies').insertOne(newCompany!)).insertedId;
        const newProduct = {
            name: productData.name,
            modelNo: productData.modelNo,
            category: productData.category,
            warranty: Number(productData.warranty),
            serviceCharge: Number(productData.serviceCharge) || 0,
            companyId: finalCompanyId,
            firmId: new ObjectId(firmId),
            createdAt: new Date(),
        };
        const productResult = await db.collection('products').insertOne(newProduct as any);
        return { productResult, newProduct };
    });
    const { productResult, newProduct } = created;

    return { 
        id: productResult.insertedId.toString(), 
        ...newProduct 
    };
}
