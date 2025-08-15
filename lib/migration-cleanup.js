const { MongoClient } = require("mongodb");

/**
 * This script performs the final cleanup step of the migration.
 * It removes the now-redundant `requesterType` field from all documents
 * in the 'serviceRequests' collection.
 */
async function cleanupRequesterType() {
  const MONGO_URI = "mongodb://localhost:27017/smart_care"; // Example: "mongodb+srv://user:pass@cluster.mongodb.net/"
  const DATABASE_NAME = "smart_care";
  // Get connection details from .env file
  const uri = MONGO_URI;
  const dbName = DATABASE_NAME;

  if (!uri || !dbName) {
    console.error(
      "Error: MONGO_URI and DB_NAME must be defined in the .env file."
    );
    process.exit(1);
  }

  const client = new MongoClient(uri);

  try {
    await client.connect();
    console.log("✅ Successfully connected to the database.");
    const db = client.db(dbName);
    const serviceRequestsCollection = db.collection("serviceRequests");

    console.log(
      "\nRemoving redundant 'requesterType' field from 'serviceRequests'..."
    );

    const result = await serviceRequestsCollection.updateMany(
      { requesterType: { $exists: true } }, // Find all documents that have the field
      { $unset: { requesterType: "" } } // Remove the field
    );

    console.log("\n✅ Cleanup complete!");
    console.log(`- Documents matched: ${result.matchedCount}`);
    console.log(`- Documents modified: ${result.modifiedCount}`);
  } catch (error) {
    console.error("\n❌ An error occurred during cleanup:", error);
  } finally {
    await client.close();
    console.log("\nDatabase connection closed.");
  }
}

cleanupRequesterType();
