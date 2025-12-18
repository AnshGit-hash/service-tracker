import { ObjectId } from "mongodb";

export type InquiryType = 'general_inquiry' | 'registration_request';
export type InquiryStatus = 'pending' | 'contacted' | 'resolved';

export interface Inquiry {
    _id?: ObjectId;
    name: string;
    email: string;
    phone: string;
    message?: string;
    type: InquiryType;
    status: InquiryStatus;
    
    // Fields specific to registration requests
    role?: string;
    firmName?: string;
    address?: string;
    website?: string;
    
    // Admin details for registration
    adminName?: string;
    adminEmail?: string;
    adminPhone?: string;

    createdAt: Date;
    updatedAt: Date;
}