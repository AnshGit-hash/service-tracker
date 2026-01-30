/*
 * TRANSPORT CHALLAN MIGRATION SCRIPT
 * ----------------------------------
 * 1. Populates 'customerName' in existing transport challan items.
 * 2. Resets 'pdfUrl' to null so they can be regenerated with the new format.
 */

const { MongoClient, ObjectId } = require('mongodb');
require('dotenv').config({ path: '.env.local' });

const MONGO_URI = process.env.MONGODB_URI;

if (!MONGO_URI) {
  console.error('Error: MONGO_URI not found in .env.local');
  process.exit(1);
}

async function migrateChallans() {
  const client = new MongoClient(MONGO_URI);
  console.log('🔌 Connecting to database...');

  try {
    await client.connect();
    const db = client.db();
    console.log('✅ Connected.');

    const challanCollection = db.collection('transportChallans');
    const serviceRequestCollection = db.collection('serviceRequests');
    const contactCollection = db.collection('contacts');

    // 1. Fetch all challans
    console.log('📥 Fetching all transport challans...');
    const challans = await challanCollection.find({}).toArray();
    console.log(`Found ${challans.length} challans.`);

    if (challans.length === 0) {
      console.log('No challans to migrate.');
      return;
    }

    // 2. Gather all Service Request IDs from all items
    const srIds = new Set();
    challans.forEach((c) => {
      if (c.items && Array.isArray(c.items)) {
        c.items.forEach((item) => {
          if (item.serviceRequestId) {
            srIds.add(new ObjectId(item.serviceRequestId));
          }
        });
      }
    });

    console.log(`🔍 Found ${srIds.size} unique Service Requests referenced.`);

    // 3. Fetch Service Requests (to get contactId)
    const serviceRequests = await serviceRequestCollection
      .find({ _id: { $in: Array.from(srIds) } })
      .project({ _id: 1, contactId: 1 })
      .toArray();

    const srMap = new Map(); // Map<String_SR_ID, ObjectId_Contact_ID>
    const contactIds = new Set();

    serviceRequests.forEach((sr) => {
      srMap.set(sr._id.toString(), sr.contactId);
      if (sr.contactId) contactIds.add(sr.contactId);
    });

    // 4. Fetch Contacts (to get names)
    console.log(`👤 Fetching ${contactIds.size} unique contacts...`);
    const contacts = await contactCollection
      .find({ _id: { $in: Array.from(contactIds) } })
      .project({ _id: 1, name: 1 })
      .toArray();

    const contactNameMap = new Map(); // Map<String_Contact_ID, String_Name>
    contacts.forEach((c) => {
      contactNameMap.set(c._id.toString(), c.name);
    });

    // 5. Build Bulk Updates
    const bulkOps = [];
    let updatedCount = 0;

    for (const challan of challans) {
      let needsUpdate = false;
      const newItems = challan.items.map((item) => {
        const itemCopy = { ...item };

        // Logic to find customer name
        if (item.serviceRequestId) {
          const srIdStr = item.serviceRequestId.toString();
          const contactId = srMap.get(srIdStr);
          
          if (contactId) {
            const contactName = contactNameMap.get(contactId.toString());
            // Update if missing or different
            if (itemCopy.customerName !== contactName) {
              itemCopy.customerName = contactName || 'Unknown';
              needsUpdate = true;
            }
          }
        }
        return itemCopy;
      });

      // If we updated items OR if we need to clear the PDF URL
      if (needsUpdate || challan.pdfUrl) {
        updatedCount++;
        bulkOps.push({
          updateOne: {
            filter: { _id: challan._id },
            update: {
              $set: { 
                items: newItems,
                pdfUrl: null // <--- CRITICAL: Resets the PDF so you can regenerate it
              },
            },
          },
        });
      }
    }

    // 6. Execute
    if (bulkOps.length > 0) {
      console.log(`🚀 Updating ${bulkOps.length} challans...`);
      const result = await challanCollection.bulkWrite(bulkOps);
      console.log('✅ Migration Complete!');
      console.log(`   Matched: ${result.matchedCount}`);
      console.log(`   Modified: ${result.modifiedCount}`);
    } else {
      console.log('✅ All challans are already up to date.');
    }

  } catch (error) {
    console.error('❌ Migration failed:', error);
  } finally {
    await client.close();
    process.exit(0);
  }
}

migrateChallans();