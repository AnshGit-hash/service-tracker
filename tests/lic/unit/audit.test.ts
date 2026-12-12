import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import {
    auditContextFrom,
    auditToCsv,
    listAudit,
    listPlanHistory,
    recordAudit,
    type AuditContext,
    type AuditEntry,
} from "@/lib/services/entitlementAudit.service";
import { setFirmOverrides, summarizeFirms } from "@/lib/services/plan.service";
import { getProviderContact } from "@/lib/entitlements/provider";
import { getProviderSetting, setProviderSetting } from "@/lib/services/providerSettings.service";
import { getDb, resetAll } from "../../ws/helpers";

const rajId = new ObjectId().toString();
const raj: AuditContext = { actor: { id: rajId, name: "Raj", role: "masterAdmin" }, requestIp: "10.0.0.1", source: "web" };
const root = join(__dirname, "../../..");

beforeEach(async () => {
    await resetAll();
    invalidateAll();
});

async function firm(name: string): Promise<ObjectId> {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name, type: "distributor", subscriptionTier: "basic" })).insertedId;
}

describe("audit service", () => {
    it("is append-only: its source has no update or delete call", () => {
        const source = readFileSync(join(root, "lib/services/entitlementAudit.service.ts"), "utf8");
        expect(source).not.toMatch(/\.(updateOne|updateMany|deleteOne|deleteMany|replaceOne|findOneAndUpdate|findOneAndDelete|findOneAndReplace|drop|bulkWrite)\(/);
        expect(source).toMatch(/\.insertMany\(/);
    });

    it("records who, when, firm, before, after and notes", async () => {
        const firmId = await firm("Acme");
        await recordAudit(raj, [{ firmId, action: "limit.set", item: "employees", before: 5, after: 10, note: " Upgraded ", internalNote: "UPI" }]);
        const { items } = await listAudit({});
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({ firmId: firmId.toString(), firmName: "Acme", action: "limit.set", item: "employees", before: 5, after: 10, note: "Upgraded", internalNote: "UPI", source: "web", actor: raj.actor });
        expect(Date.now() - new Date(items[0].at).getTime()).toBeLessThan(10_000);
    });

    it("filters by firm, actor, action and date, and pages with a cursor", async () => {
        const a = await firm("A");
        const b = await firm("B");
        const priya: AuditContext = { ...raj, actor: { id: new ObjectId().toString(), name: "Priya", role: "masterAdmin" } };
        for (let i = 0; i < 5; i++) await recordAudit(raj, [{ firmId: a, action: "module.set", item: `m${i}`, before: true, after: false }]);
        await recordAudit(priya, [{ firmId: b, action: "limit.set", item: "employees", before: 1, after: 2 }]);

        expect((await listAudit({ firmId: b.toString() })).items).toHaveLength(1);
        expect((await listAudit({ actorId: rajId })).items).toHaveLength(5);
        expect((await listAudit({ action: "limit.set" })).items.map((e) => e.actor)).toEqual([{ id: (priya.actor as { id: string }).id, name: "Priya", role: "masterAdmin" }]);
        expect((await listAudit({ from: new Date(Date.now() + 60_000) })).items).toHaveLength(0);
        expect((await listAudit({ to: new Date(Date.now() + 60_000) })).items).toHaveLength(6);

        const first = await listAudit({ limit: 4 });
        expect(first.items).toHaveLength(4);
        expect(first.nextCursor).toBeTruthy();
        const second = await listAudit({ limit: 4, cursor: first.nextCursor! });
        expect(second.items).toHaveLength(2);
        expect(second.nextCursor).toBeNull();
        expect(new Set([...first.items, ...second.items].map((e) => e.id)).size).toBe(6);
    });

    it("plan history is scoped to the firm and hides the internal note, ids and emails", async () => {
        const a = await firm("A");
        const b = await firm("B");
        await recordAudit(raj, [
            { firmId: a, action: "module.set", item: "tally-billing", before: true, after: false, note: "Moved to Pro plan", internalNote: "secret deal" },
            { firmId: b, action: "module.set", item: "reports", before: true, after: false, note: "other firm" },
        ]);
        const { items } = await listPlanHistory(a.toString(), {});
        expect(items).toEqual([{ at: expect.any(String), action: "module.set", item: "tally-billing", before: true, after: false, by: "SmartCare", note: "Moved to Pro plan" }]);
        expect(JSON.stringify(items)).not.toMatch(/secret deal|internalNote|Raj|requestIp|10\.0\.0\.1/);
    });

    it("exports CSV with the contract columns, quoting and formula protection", () => {
        const entry: AuditEntry = {
            id: "1", at: "2026-12-11T05:30:00.000Z", actor: { id: rajId, name: "Raj", role: "masterAdmin" }, firmId: "f", firmName: 'Acme, "Ltd"', action: "limit.set", item: "employees",
            before: 5, after: { a: 1 }, note: "=HYPERLINK(1)", internalNote: null, source: "web",
        };
        const lines = auditToCsv([entry]).trim().split("\r\n");
        expect(lines[0]).toBe("at,firm,actor,action,item,before,after,note,internalNote");
        expect(lines[1]).toBe(`2026-12-11T05:30:00.000Z,"Acme, ""Ltd""",Raj,limit.set,employees,5,"{""a"":1}",'=HYPERLINK(1),`);
    });

    it("derives source and ip from the request", () => {
        const headers = (map: Record<string, string>) => ({ headers: { get: (name: string) => map[name] ?? null } });
        expect(auditContextFrom(headers({ "x-sc-client": "mobile/2.1.0", "x-forwarded-for": "1.2.3.4, 5.6.7.8" }), raj.actor as never)).toMatchObject({ source: "mobile", requestIp: "5.6.7.8" });
        expect(auditContextFrom(headers({}), raj.actor as never)).toMatchObject({ source: "web", requestIp: null });
    });
});

describe("provider setting", () => {
    it("is empty until set, then stored in systemSettings and audited as provider.set", async () => {
        expect(await getProviderSetting()).toEqual({ provider: null, updatedAt: null });
        expect(await getProviderContact()).toBeNull();
        const saved = await setProviderSetting({ name: "SmartCare Support", email: "support@smarttcare.com", phone: "" }, raj);
        expect(saved.provider).toEqual({ name: "SmartCare Support", email: "support@smarttcare.com", phone: null });
        expect(await getProviderContact()).toEqual(saved.provider);
        const doc = await (await getDb()).collection("systemSettings").findOne({ _id: "provider" as never });
        expect(doc).toMatchObject({ name: "SmartCare Support", email: "support@smarttcare.com", phone: null });
        await setProviderSetting({ name: "SmartCare", phone: "+91 90000 00000" }, raj);
        const { items } = await listAudit({ action: "provider.set" });
        expect(items).toHaveLength(2);
        expect(items[0]).toMatchObject({ item: "provider", firmId: null, before: { name: "SmartCare Support" }, after: { name: "SmartCare", email: null, phone: "+91 90000 00000" } });
        expect(items[1].before).toBeNull();
    });

    it("needs a name and an email or a phone", async () => {
        for (const body of [{ name: "X" }, { name: "", email: "a@b.co" }, { name: "X", email: "not-an-email" }, { name: "X", phone: "abc" }, { name: "X", email: "a@b.co", extra: 1 }]) {
            await expect(setProviderSetting(body, raj)).rejects.toMatchObject({ status: 400 });
        }
        expect(await getProviderContact()).toBeNull();
    });
});

describe("firm list summary", () => {
    it("reports plan, modules on, override marker, access state and this period's alerts", async () => {
        const a = await firm("A");
        const b = await firm("B");
        await setFirmOverrides(a.toString(), { modules: { "tally-billing": false } }, raj);
        const db = await getDb();
        const period = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
        await db.collection("usageAlerts").insertMany([
            { _id: `${a}:monthlyServiceRequests:${period}:80` as never, firmId: a, resource: "monthlyServiceRequests", period, threshold: 80, at: new Date() },
            { _id: `${a}:monthlyServiceRequests:2020-01:100` as never, firmId: a, resource: "monthlyServiceRequests", period: "2020-01", threshold: 100, at: new Date() },
            // employee, product and storage alerts are written once per plan with period "all"
            { _id: `${a}:employees:all:100` as never, firmId: a, resource: "employees", period: "all", threshold: 100, at: new Date() },
            { _id: `${a}:products:all:80` as never, firmId: a, resource: "products", period: "all", threshold: 80, at: new Date() },
        ]);
        const summary = await summarizeFirms([a.toString(), b.toString(), "bad-id"]);
        expect(summary.get(a.toString())).toMatchObject({ plan: { templateKey: "legacy-basic", name: "Legacy (Basic)" }, modulesOn: 18, modulesTotal: 20, overridden: true, access: { state: "active" }, limitAlerts: 3 });
        expect(summary.get(b.toString())).toMatchObject({ modulesOn: 19, overridden: false, limitAlerts: 0 });
    });
});

describe("static guarantees", () => {
    const owned = ["lib/services/plan.service.ts", "lib/services/entitlementAudit.service.ts", "lib/services/providerSettings.service.ts"];

    it("no code path writes to the users collection", () => {
        for (const file of owned) {
            const source = readFileSync(join(root, file), "utf8");
            const writes = [...source.matchAll(/collection(?:<[^>]*>)?\(\s*["']users["']\s*\)\s*\.(\w+)/g)].map((m) => m[1]);
            expect(writes.filter((method) => method !== "countDocuments"), file).toEqual([]);
        }
    });

    it("every master-admin route of this task is masterAdmin-only and plan-history is firmAdmin-only", () => {
        const files: string[] = [];
        const walk = (dir: string) => {
            for (const name of readdirSync(dir)) {
                const path = join(dir, name);
                if (statSync(path).isDirectory()) walk(path);
                else if (name === "route.ts") files.push(path);
            }
        };
        for (const dir of ["plans", "audit", "settings/provider", "firms/[id]/entitlements"]) walk(join(root, "app/api/master-admin", dir));
        expect(files.length).toBeGreaterThanOrEqual(8);
        for (const file of files) {
            const source = readFileSync(file, "utf8");
            const exports = [...source.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = (.+);/g)];
            expect(exports.length, file).toBeGreaterThan(0);
            for (const [, , expression] of exports) expect(expression, file).toMatch(/^withAuth\(\w+, \["masterAdmin"\]\)$/);
        }
        const history = readFileSync(join(root, "app/api/firm-admin/plan-history/route.ts"), "utf8");
        expect(history).toMatch(/export const GET = withAuth\(getHandler, \["firmAdmin"\]\)/);
        expect(history).toContain("token.firmId");
        expect(history).not.toMatch(/searchParams.*firmId/);
    });

    it("audit has no mutating route: only GET on the audit route", () => {
        const source = readFileSync(join(root, "app/api/master-admin/audit/route.ts"), "utf8");
        expect([...source.matchAll(/export const (\w+)/g)].map((m) => m[1])).toEqual(["GET"]);
    });
});
