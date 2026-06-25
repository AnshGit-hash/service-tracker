import { ObjectId } from "mongodb";

export interface ServiceContact {
    _id: ObjectId;
    firmId: ObjectId;
    name: string;
    phone: string;
    email?: string;
    address: string;
    createdAt: Date;
    legacyContactId?: ObjectId | null;
}
