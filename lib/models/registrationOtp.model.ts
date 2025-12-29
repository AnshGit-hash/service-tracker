import { ObjectId } from "mongodb";

export interface RegistrationOtp {
    _id?: ObjectId;
    phone: string;
    otp: string;
    createdAt: Date;
}