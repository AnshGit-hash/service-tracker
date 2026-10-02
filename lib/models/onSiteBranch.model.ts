import { ObjectId } from "mongodb";

/**
 * An on-site service center ("branch") of a firm: its own manager login, its own engineers
 * and its own parts / replacement-unit stock. Lives in the 'onSiteBranches' collection.
 *
 * Not to be confused with the `service-center` role, which is an external repair house that
 * receives RMA units.
 */
export interface OnSiteBranch {
    _id: ObjectId;
    firmId: ObjectId;
    name: string;
    /** Short code shown in lists and on transfer numbers, e.g. "DEL". Optional. */
    code?: string;
    address?: string;
    city?: string;
    state?: string;
    /** The center's own pincode. */
    pincode?: string;
    /** Pincodes it serves; used to suggest the right center for a new ticket. */
    servicePincodes: string[];
    contactName?: string;
    contactPhone?: string;
    /** The user (role 'branchManager') that runs this center. */
    managerUserId: ObjectId;
    status: 'active' | 'inactive';
    createdAt: Date;
    updatedAt: Date;
    createdByUserId: ObjectId;
}

export interface OnSiteBranchDisplay {
    id: string;
    name: string;
    code: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    pincode: string | null;
    servicePincodes: string[];
    contactName: string | null;
    contactPhone: string | null;
    status: 'active' | 'inactive';
    manager: { id: string; name: string; email: string; phone: string; status: string } | null;
    engineerCount: number;
    openTickets: number;
    closedTickets: number;
    /** Good / faulty part counts and unit counts, for the list cards. */
    stock: { goodParts: number; faultyParts: number; availableUnits: number; faultyUnits: number };
    createdAt: string;
}
