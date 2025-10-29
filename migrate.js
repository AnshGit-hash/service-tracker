/*
 * ONE-TIME MIGRATION SCRIPT
 * --------------------------
 * This script fixes the serviceRequests collection by:
 * 1. Adding the correct 'modelNo' field to each serviced product.
 * 2. Removing the old 'model' field from each serviced product.
 */
const { MongoClient, ObjectId } = require('mongodb');

// Automatically load the .env.local file
require('dotenv').config({ path: '.env.local' });

const MONGO_URI = process.env.MONGODB_URI;

if (!MONGO_URI) {
  console.error(
    'Error: MONGO_URI not found. Make sure it is set in your .env.local file.'
  );
  process.exit(1);
}

async function migrateData() {
  const client = new MongoClient(MONGO_URI);
  console.log('Connecting to database...');

  try {
    await client.connect();
    const db = client.db(); // Assumes your DB name is in the MONGO_URI
    console.log('✅ Connected successfully.');

    const productsCollection = db.collection('products');
    const serviceRequestsCollection = db.collection('serviceRequests');

    // 1. Create a cache of all product models
    console.log('Fetching all products to create a model cache...');
    const products = await productsCollection
      .find({}, { projection: { modelNo: 1 } })
      .toArray();

    const productModelCache = new Map();
    for (const product of products) {
      productModelCache.set(product._id.toString(), product.modelNo || null);
    }
    console.log(`✅ Product cache created with ${productModelCache.size} entries.`);

    // 2. Get all service requests
    console.log('Fetching all service requests to process...');
    const serviceRequests = await serviceRequestsCollection.find({}).toArray();
    console.log(`Found ${serviceRequests.length} service requests.`);

    let updatedCount = 0;
    const bulkOps = []; // We will use a bulk write for efficiency

    // 3. Process each service request in memory
    for (const request of serviceRequests) {
      let needsUpdate = false;

      const newServicedProducts = request.servicedProducts.map((sp) => {
        // Create a copy of the serviced product
        const newSp = { ...sp };

        const productIdString = sp.productId ? sp.productId.toString() : null;
        let correctModelNo = null;

        if (productIdString && productModelCache.has(productIdString)) {
          correctModelNo = productModelCache.get(productIdString);
        }

        // Check if an update is needed
        if (sp.hasOwnProperty('model') || sp.modelNo !== correctModelNo) {
          needsUpdate = true;
        }

        // Add/update the new modelNo field
        newSp.modelNo = correctModelNo;

        // Delete the old model field
        delete newSp.model;

        return newSp;
      });

      if (needsUpdate) {
        updatedCount++;
        // Add this operation to our bulk list
        bulkOps.push({
          updateOne: {
            filter: { _id: new ObjectId(request._id) },
            update: {
              $set: { servicedProducts: newServicedProducts },
            },
          },
        });
      }
    }

    // 4. Execute the bulk update
    if (bulkOps.length > 0) {
      console.log(
        `\nFound ${updatedCount} documents that need migration. Executing bulk update...`
      );
      const result = await serviceRequestsCollection.bulkWrite(bulkOps);
      console.log('✅ Migration complete.');
      console.log(
        `Documents matched: ${result.matchedCount}, Documents modified: ${result.modifiedCount}`
      );
    } else {
      console.log(
        '✅ All documents are already up-to-date. No migration needed.'
      );
    }
  } catch (error) {
    console.error('\n❌ An error occurred during migration:', error);
  } finally {
    await client.close();
    console.log('Database connection closed.');
    process.exit(0);
  }
}

// Run the migration
migrateData();