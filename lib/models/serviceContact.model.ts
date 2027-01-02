import { ObjectId } from "mongodb";

export interface ServiceContact {
    _id: ObjectId;
    firmId: ObjectId;
    name: string;
    /** Empty for a center that was typed in a status form without a phone (see findOrCreateServiceContact). */
    phone: string;
    email?: string;
    address: string;
    createdAt: Date;
    legacyContactId?: ObjectId | null;
}
