/**
 * Creates the first master admin of a SaaS database (ARCHITECTURE P2.11.1). SaaS build only: a single-firm install creates
 * its owner in the setup wizard.
 *
 *   npx tsx scripts/create-master-admin.ts --db <database> --name "<name>" --email <email> --phone <phone> [--uri <mongodb uri>] [--another]
 *
 * - The password is read from MASTER_ADMIN_PASSWORD, or typed at a hidden prompt. It is never a command-line argument.
 * - `--db` is required (no default). A local server (127.0.0.1, localhost, ::1) runs straight away. Any other target needs
 *   the database name typed back at the prompt, or `--confirm-db <name>` with the same name.
 * - Nothing is written when a user with that email or phone exists, or when a master admin already exists (add `--another`).
 */
import path from "node:path";
import readline from "node:readline";
import bcrypt from "bcrypt";
import { MongoClient, type Db } from "mongodb";

export const MIN_PASSWORD_LENGTH = 8;

export interface CliArgs {
    db?: string;
    uri?: string;
    name?: string;
    email?: string;
    phone?: string;
    confirmDb?: string;
    another: boolean;
}

export function parseArgs(argv: string[]): CliArgs {
    const args: CliArgs = { another: false };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            const next = argv[++i];
            if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value.`);
            return next;
        };
        if (arg === "--db") args.db = value();
        else if (arg === "--uri") args.uri = value();
        else if (arg === "--name") args.name = value();
        else if (arg === "--email") args.email = value();
        else if (arg === "--phone") args.phone = value();
        else if (arg === "--confirm-db") args.confirmDb = value();
        else if (arg === "--another") args.another = true;
        else throw new Error(`Unknown option ${arg}. The password is not an option: set MASTER_ADMIN_PASSWORD or type it when asked.`);
    }
    return args;
}

/** The hosts of a connection string, without credentials. */
export function hostsOf(uri: string): string[] {
    const authority = uri.replace(/^mongodb(\+srv)?:\/\//, "").replace(/^[^@/]*@/, "").split(/[/?]/)[0];
    return authority.split(",").map((host) => host.trim().replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1")).filter(Boolean);
}

/** True only when every host in the string is this machine. `mongodb+srv` is never local. */
export function isLocalTarget(uri: string): boolean {
    if (uri.startsWith("mongodb+srv://")) return false;
    const hosts = hostsOf(uri);
    return hosts.length > 0 && hosts.every((host) => ["127.0.0.1", "localhost", "::1"].includes(host));
}

export interface NewMasterAdmin {
    name: string;
    email: string;
    phone: string;
    password: string;
}

export function validateInput(input: Partial<NewMasterAdmin>): NewMasterAdmin {
    const name = input.name?.trim();
    const email = input.email?.trim();
    const phone = input.phone?.trim();
    if (!name) throw new Error("--name is required.");
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("--email must be a valid email address.");
    if (!phone || phone.replace(/\D/g, "").length < 7) throw new Error("--phone must be a valid phone number.");
    if (!input.password || input.password.length < MIN_PASSWORD_LENGTH) throw new Error(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    return { name, email, phone, password: input.password };
}

/** Writes one `masterAdmin` user (no firm, active). Returns its id as a string. */
export async function createMasterAdmin(db: Db, input: NewMasterAdmin, options: { another: boolean }): Promise<string> {
    const users = db.collection("users");
    if (!options.another && (await users.countDocuments({ role: "masterAdmin" })) > 0) {
        throw new Error("A master admin already exists. Nothing was changed (use --another to add one more).");
    }
    const clash = await users.findOne({ $or: [{ email: input.email }, { phone: input.phone }] }, { projection: { email: 1 } });
    if (clash) throw new Error("A user with this email or phone already exists. Nothing was changed.");
    const password = await bcrypt.hash(input.password, 10);
    const result = await users.insertOne({
        name: input.name, email: input.email, phone: input.phone, password,
        role: "masterAdmin", status: "active", firmId: null, createdAt: new Date(),
    });
    return result.insertedId.toString();
}

function ask(question: string, hidden: boolean): Promise<string> {
    if (!process.stdin.isTTY) throw new Error(`"${question.trim()}" needs a terminal. Run interactively, or use the environment / flags.`);
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        if (hidden) {
            const out = rl as unknown as { _writeToOutput: (text: string) => void };
            out._writeToOutput = (text) => { if (text.includes(question)) process.stdout.write(text); };
        }
        rl.question(question, (answer) => {
            rl.close();
            if (hidden) process.stdout.write("\n");
            resolve(answer);
        });
    });
}

async function confirmTarget(uri: string, db: string, confirmDb: string | undefined): Promise<void> {
    console.log(`Target: host=${hostsOf(uri).join(",")} db=${db}`);
    if (isLocalTarget(uri)) return;
    if (confirmDb !== undefined) {
        if (confirmDb !== db) throw new Error("--confirm-db does not match --db. Nothing was changed.");
        return;
    }
    const answer = await ask(`This is NOT a local database. Type the database name (${db}) to continue: `, false);
    if (answer.trim() !== db) throw new Error("Not confirmed. Nothing was changed.");
}

export async function main(argv: string[]): Promise<number> {
    if ((process.env.SMARTCARE_EDITION ?? "saas") === "single-firm") throw new Error("This script is for the SaaS build. A single-firm install creates its owner in the setup wizard.");
    const args = parseArgs(argv);
    if (!args.db) throw new Error("--db <database> is required (there is no default).");
    const uri = args.uri ?? process.env.MONGODB_URI;
    if (!uri) throw new Error("Give --uri or set MONGODB_URI.");
    await confirmTarget(uri, args.db, args.confirmDb);

    const password = process.env.MASTER_ADMIN_PASSWORD || (await ask("Password for the new master admin: ", true));
    const input = validateInput({ name: args.name, email: args.email, phone: args.phone, password });

    const client = await MongoClient.connect(uri);
    try {
        const id = await createMasterAdmin(client.db(args.db), input, { another: args.another });
        console.log(`Created master admin ${input.email} (id ${id}).`);
    } finally {
        await client.close();
    }
    return 0;
}

if (path.basename(process.argv[1] ?? "") === "create-master-admin.ts") {
    main(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (error) => {
            console.error(`Refusing to run: ${error instanceof Error ? error.message : error}`);
            process.exit(2);
        },
    );
}
