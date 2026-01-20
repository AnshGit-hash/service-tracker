import { ObjectId } from "mongodb";

// Represents a contact document in the 'contacts' collection
export interface Contact {
    _id: ObjectId;
    firmId: ObjectId; // The firm this contact belongs to
    name: string;
    phone: string;
    type: 'customer' | 'dealer' | 'service_center'; // <-- Added 'service_center'
    email: string;
    address: string;
    createdAt: Date;
}