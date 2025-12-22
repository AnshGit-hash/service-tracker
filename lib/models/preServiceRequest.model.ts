import { ObjectId } from "mongodb";

// Represents a temporary 'floating' service request created by a customer
export interface PreServiceRequest {
    _id?: ObjectId;
    preRmaCode: string; // Unique short code (e.g., PRE-A1B2)
    customerUserId: ObjectId; // The customer who created it
    firmId: ObjectId; // The firm selected by the customer
    data: {
        servicedProducts: any[]; // Snapshot of the product details entered
    };
    createdAt: Date; // TTL Index should be applied to this field (5 days)
}