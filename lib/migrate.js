// lib/migrate-request-count.js
const { MongoClient } = require("mongodb");

// --- IMPORTANT: CONFIGURE YOUR DATABASE CONNECTION ---
const uri = process.env.MONGODB_URI || "mongodb://admin:Dksgkp%40%23135%40%23@127.0.0.1:27017/smart-care?tls=true&authSource=admin&tlsAllowInvalidHostnames=true";
const dbName = process.env.MONGODB_DB || "smart-care";

const client = new MongoClient(uri);

/**
 * Migrates the firms collection to add monthlyRequestCount.
 * @param {Db} db - The database instance.
 */
async function migrateRequestCount(db) {
  console.log("Starting migration for service request counts...");
  const firmsCollection = db.collection("firms");
  const serviceRequestsCollection = db.collection("serviceRequests");

  const allFirms = await firmsCollection.find({}).toArray();

  let updatedCount = 0;

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const endOfMonth = new Date(startOfMonth);
  endOfMonth.setMonth(endOfMonth.getMonth() + 1);

  for (const firm of allFirms) {
    const monthlyRequestCount = await serviceRequestsCollection.countDocuments({
      firmId: firm._id,
      createdAt: { $gte: startOfMonth, $lt: endOfMonth },
    });

    const result = await firmsCollection.updateOne(
      { _id: firm._id },
      { $set: { monthlyRequestCount: monthlyRequestCount } }
    );

    if (result.modifiedCount > 0) {
      updatedCount++;
      console.log(
        `Updated firm ${firm.name} with ${monthlyRequestCount} requests this month.`
      );
    }
  }

  console.log(
    `✅ Request Count Migration Complete: ${updatedCount} firms were updated.`
  );
}

/**
 * Main function to connect to the database and run the migration.
 */
async function runMigration() {
  if (uri === "YOUR_MONGODB_CONNECTION_STRING") {
    console.error(
      "❌ ERROR: Please update the 'uri' variable in the script with your MongoDB connection string."
    );
    return;
  }

  try {
    await client.connect();
    console.log("Successfully connected to the database.");
    const db = client.db(dbName);

    // Run the migration function
    await migrateRequestCount(db);
  } catch (error) {
    console.error("❌ An error occurred during the migration process:", error);
  } finally {
    await client.close();
    console.log("Database connection closed.");
  }
}

// --- Execute the migration ---
runMigration();
