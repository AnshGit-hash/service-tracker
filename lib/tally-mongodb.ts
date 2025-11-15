// lib/tally-mongodb.ts
import { Db, MongoClient } from 'mongodb';

const MONGODB_TALLY_URI = process.env.MONGODB_TALLY_URI;
const MONGODB_TALLY_DB = process.env.MONGODB_TALLY_DB;

if (!MONGODB_TALLY_URI) {
  throw new Error('Please define the MONGODB_TALLY_URI environment variable (your tally_database connection string)');
}

if (!MONGODB_TALLY_DB) {
  throw new Error('Please define the MONGODB_TALLY_DB environment variable (e.g., "tally_database")');
}

let cachedTallyClient: MongoClient | null = null;
let cachedTallyDb: Db | null = null;

export async function connectToTallyDatabase() {
  if (cachedTallyClient && cachedTallyDb) {
    return { client: cachedTallyClient, db: cachedTallyDb };
  }

  const client = await MongoClient.connect(MONGODB_TALLY_URI!);
  const db = client.db(MONGODB_TALLY_DB);

  cachedTallyClient = client;
  cachedTallyDb = db;

  return { client, db };
}