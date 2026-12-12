// lib/tally-mongodb.ts
import { Db, MongoClient } from 'mongodb';
import { isSingleFirm } from '@/lib/edition';
import { readSettings } from '@/lib/integrations/settings-store';

export const TALLY_SETUP_NEEDED_CODE = 'TALLY_SETUP_NEEDED';

/** Thrown by `connectToTallyDatabase` when the Tally database is not configured on this server. */
export class TallyNotConfiguredError extends Error {
  readonly code = TALLY_SETUP_NEEDED_CODE;
  constructor(variable: string) {
    super(`Setup needed: Tally is not connected on this server (${variable} is not set).`);
    this.name = 'TallyNotConfiguredError';
  }
}

/** The body of the 503 a tally route returns while Tally is not configured. */
export function tallySetupNeededBody(error: TallyNotConfiguredError) {
  return { error: error.message, code: error.code };
}

let cachedTallyClient: MongoClient | null = null;
let cachedTallyDb: Db | null = null;

// The settings are read on first use, not at import: only tally routes need them, so a server without Tally boots and
// every other route works.
export async function connectToTallyDatabase() {
  if (cachedTallyClient && cachedTallyDb) {
    return { client: cachedTallyClient, db: cachedTallyDb };
  }

  const uri = process.env.MONGODB_TALLY_URI;
  const dbName = process.env.MONGODB_TALLY_DB;
  if (!uri) throw new TallyNotConfiguredError('MONGODB_TALLY_URI');
  if (!dbName) throw new TallyNotConfiguredError('MONGODB_TALLY_DB');

  const client = await MongoClient.connect(uri);
  const db = client.db(dbName);

  cachedTallyClient = client;
  cachedTallyDb = db;

  return { client, db };
}

/** Every Tally collection name, without MongoDB's own `system.*` ones. */
export async function listTallyCollectionNames(tallyDb: Db): Promise<string[]> {
  return (await tallyDb.listCollections().toArray()).map((c) => c.name).filter((name) => !name.startsWith('system.')).sort();
}

/**
 * What a firm may search in Tally Billing. SaaS: the firm's `accessibleTallyCollections` (empty = none), as before.
 * Single-firm: the owner's choice in settings; the literal "all" (the default) means no filter.
 */
export async function allowedTallyCollections(firm: { accessibleTallyCollections?: string[] }): Promise<string[] | 'all'> {
  if (isSingleFirm()) return (await readSettings()).tally?.collections ?? 'all';
  return firm.accessibleTallyCollections ?? [];
}
