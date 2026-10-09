// Seeds the throwaway local DB (mongod :27099) for the mobile QA run. Never run against anything else.
import { connect, seed, api, PASSWORD } from "../security/lib.mjs";
const { client, db } = await connect();
if (!/qa_smartcare/.test(db.databaseName)) throw new Error("refusing: not the QA db");
const ids = await seed(db);
console.log(JSON.stringify(Object.fromEntries(Object.entries(ids).map(([k,v])=>[k,String(v)])), null, 1));
await client.close();
