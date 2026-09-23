import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { type Company } from "@/lib/models/company.model";

export async function getCompaniesByFirm(firmId: string): Promise<Omit<Company, '_id'> & { id: string }[]> {
    const { db } = await connectToDatabase();
    const companies = await db.collection('companies').find(
        { firmId: new ObjectId(firmId) }
    ).project({
        id: { $toString: '$_id' },
        _id: 0,
        name: 1,
        address: 1,
        contact: 1,
        email: 1,
        website: 1
    }).toArray();
    return companies as any;
}

export async function createCompany(companyData: Omit<Company, '_id' | 'createdAt'>): Promise<Company> {
    const { db } = await connectToDatabase();

    const existingCompany = await db.collection('companies').findOne({ 
        name: { $regex: `^${companyData.name}$`, $options: 'i' },
        firmId: new ObjectId(companyData.firmId)
    });
    if (existingCompany) {
        throw new Error("You have already added a company with this name.");
    }
    
    const newCompany = {
        ...companyData,
        firmId: new ObjectId(companyData.firmId),
        createdAt: new Date(),
    };

    const result = await db.collection('companies').insertOne(newCompany as any);
    return { ...newCompany, _id: result.insertedId };
}

export async function updateCompany(companyId: string, firmId: string, updateData: Partial<Company>): Promise<boolean> {
    const { db } = await connectToDatabase();
    const result = await db.collection("companies").updateOne(
      { _id: new ObjectId(companyId), firmId: new ObjectId(firmId) },
      { $set: { 
          name: updateData.name, 
          email: updateData.email, 
          contact: updateData.contact || "", 
          address: updateData.address || "", 
          website: updateData.website || "" 
        } 
      }
    );
    if (result.matchedCount === 0) {
        throw new Error("Company not found or access denied.");
    }
    return result.modifiedCount > 0;
}

export async function getCompanyCommonDetails(companyId: string, firmId: string) {
    const { db } = await connectToDatabase();
    const company = await db.collection("companies").findOne(
        { _id: new ObjectId(companyId), firmId: new ObjectId(firmId) },
        { projection: { commonStatusDetails: 1 } }
    );
    if (!company) throw new Error("Company not found or access denied.");
    return company.commonStatusDetails || {};
}

export async function updateCompanyCommonDetails(companyId: string, firmId: string, status: string, newDetails: Record<string, any>) {
    const { db } = await connectToDatabase();
    const company = await db.collection("companies").findOne(
        { _id: new ObjectId(companyId), firmId: new ObjectId(firmId) },
        { projection: { commonStatusDetails: 1 } }
    );
    if (!company) throw new Error("Company not found or access denied.");

    const commonDetails = company.commonStatusDetails || {};
    if (!commonDetails[status]) {
        commonDetails[status] = {};
    }

    for (const key in newDetails) {
        if (Object.prototype.hasOwnProperty.call(newDetails, key)) {
            const newValue = newDetails[key];
            const existingValue = commonDetails[status][key];
            const combinedValues = Array.isArray(existingValue) ? [...existingValue] : (existingValue !== undefined ? [existingValue] : []);
            if (!combinedValues.includes(newValue)) {
                combinedValues.push(newValue);
            }
            commonDetails[status][key] = combinedValues;
        }
    }

    await db.collection("companies").updateOne(
        { _id: new ObjectId(companyId), firmId: new ObjectId(firmId) },
        { $set: { commonStatusDetails: commonDetails } }
    );
    return true;
}
