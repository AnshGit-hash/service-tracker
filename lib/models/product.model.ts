import { ObjectId } from "mongodb";

// Represents a product document in the 'products' collection
export interface Product {
    _id: ObjectId;
    name: string;
    modelNo: string;
    category: string;
    warranty: number;
    serviceCharge: number;
    companyId: ObjectId; // The company that makes this product
    firmId: ObjectId; // The firm that services this product
    createdAt: Date;
}
