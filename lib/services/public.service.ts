import { connectToDatabase } from "@/lib/mongodb";

/**
 * Publicly fetches a single service request by its RMA code.
 * @param rma - The RMA code to search for.
 */
export async function getServiceRequestByRma(rma: string) {
    const { db } = await connectToDatabase();
    const requests = await db.collection('serviceRequests').aggregate([
        { $match: { rmaCode: rma.toUpperCase() } },
        { $limit: 1 },
        { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
        { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
        { $lookup: { from: 'firms', localField: 'firmId', foreignField: '_id', as: 'firmInfo' } },
        { $unwind: { path: "$firmInfo", preserveNullAndEmptyArrays: true } },
        {
            $project: {
                id: { $toString: '$_id' },
                _id: 0,
                rmaCode: 1,
                status: 1,
                createdAt: 1,
                updatedAt: 1,
                servicedProducts: {
                    $map: {
                        input: "$servicedProducts",
                        as: "p",
                        in: {
                            productName: "$$p.productName",
                            model: "$$p.model",
                            items: "$$p.items"
                        }
                    }
                },
                requesterInfo: {
                    name: "$requesterInfo.name",
                    phone: "$requesterInfo.phone",
                },
                firmInfo: {
                    name: "$firmInfo.name",
                    address: "$firmInfo.address",
                    phone: "$firmInfo.phone"
                }
            }
        }
    ]).toArray();

    return requests.length > 0 ? requests[0] : null;
}

/**
 * Phone numbers are stored exactly as they were typed ("+91 98765 43210",
 * "98765-43210", "9876543210" ...), so an exact string match misses contacts
 * whose number is the same but formatted differently. This builds a filter that
 * matches the same 10-digit Indian number regardless of spaces, dashes or a
 * leading +91 / 91 / 0. Anything that isn't a 10-digit local number (e.g. an
 * international number) falls back to the exact string.
 */
function phoneMatchFilter(phone: string) {
    const digits = phone.replace(/\D/g, "");
    const local = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits.startsWith("0") && digits.length === 11 ? digits.slice(1) : digits;
    if (local.length !== 10) return { phone };
    const pattern = `^\\D*(?:(?:91|0)\\D*)?${local.split("").join("\\D*")}\\D*$`;
    return { $or: [{ phone }, { phone: { $regex: pattern } }] };
}

/**
 * Publicly fetches all service requests associated with a phone number.
 * @param phone - The phone number to search for.
 */
export async function getServiceRequestsByPhone(phone: string) {
    const { db } = await connectToDatabase();
    const contacts = await db.collection('contacts').find(phoneMatchFilter(phone)).toArray();
    if (!contacts || contacts.length === 0) {
        return [];
    }
    const contactIds = contacts.map(c => c._id);
    const requests = await db.collection('serviceRequests').aggregate([
        { $match: { contactId: { $in: contactIds } } },
        { $sort: { createdAt: -1 } },
        { $lookup: { from: 'contacts', localField: 'contactId', foreignField: '_id', as: 'requesterInfo' } },
        { $unwind: { path: "$requesterInfo", preserveNullAndEmptyArrays: true } },
        { $lookup: { from: 'firms', localField: 'firmId', foreignField: '_id', as: 'firmInfo' } },
        { $unwind: { path: "$firmInfo", preserveNullAndEmptyArrays: true } },
        {
            $project: {
                id: { $toString: '$_id' },
                _id: 0,
                rmaCode: 1,
                status: 1,
                createdAt: 1,
                updatedAt: 1,
                servicedProducts: {
                    $map: {
                        input: "$servicedProducts",
                        as: "p",
                        in: {
                            productName: "$$p.productName",
                            model: "$$p.model",
                            items: "$$p.items"
                        }
                    }
                },
                requesterInfo: {
                    name: "$requesterInfo.name",
                    phone: "$requesterInfo.phone",
                },
                firmInfo: {
                    name: "$firmInfo.name",
                    address: "$firmInfo.address",
                    phone: "$firmInfo.phone"
                }
            }
        }
    ]).toArray();
    
    return requests;
}
