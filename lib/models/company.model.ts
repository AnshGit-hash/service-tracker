import { ObjectId } from "mongodb";

// Represents a company document in the 'companies' collection
export interface Company {
    _id: ObjectId;
    name: string;
    email: string;
    website: string;
    contact: string;
    address: string;
    firmId: ObjectId; // The firm that created this company
    createdAt: Date;
    commonStatusDetails?: Record<string, any>;
}
