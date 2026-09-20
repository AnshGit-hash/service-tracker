import { connectToDatabase } from "@/lib/mongodb";
import { phoneMatchFilter } from "@/lib/utils/phone";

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
