import { ObjectId } from "mongodb";

export interface Notification {
    _id?: ObjectId;
    firmId: ObjectId;
    message: string;
    type: 'payment_reminder' | 'system_alert'; // You can extend this
    isRead: boolean;
    createdAt: Date;
    createdByUserId?: ObjectId; // Optional: who sent it
}