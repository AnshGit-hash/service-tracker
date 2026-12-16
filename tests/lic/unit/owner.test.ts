import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { FIRM_ADMIN_ROLES, isFirmAdminRole } from "@/lib/auth/roles";
import type { DecodedToken } from "@/lib/models/user.model";
import { handleLogin } from "@/lib/services/login.service";
import { createAdmin, listAdmins, passwordPolicyError, resetAdminPassword, setAdminStatus, updateAdmin } from "@/lib/services/owner.service";
import { getDb, resetAll } from "../../ws/helpers";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";

const OWNER_PW = "owner-pass-1234";
const ADMIN_PW = "admin-pass-1234";
let ownerHash: string;
let adminHash: string;

async function seedFirm() {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name: `Firm ${new ObjectId()}`, type: "distributor", subscriptionTier: "basic", enableWhatsApp: true })).insertedId;
}
async function seedUser(firmId: ObjectId | null, role: string, extra: Record<string, unknown> = {}) {
    const db = await getDb();
    const { insertedId } = await db.collection("users").insertOne({
        name: `${role} ${new ObjectId()}`, email: `${new ObjectId()}@t.test`, phone: `9${Math.floor(Math.random() * 1e9)}`.padEnd(10, "0"),
        password: role === "owner" ? ownerHash : adminHash, role, status: "active", firmId, ...extra,
    });
    return (await db.collection("users").findOne({ _id: insertedId }))!;
}
const tokenOf = (user: Record<string, any>): DecodedToken =>
    ({ id: String(user._id), role: user.role, firmId: user.firmId ? String(user.firmId) : null, email: "", phone: "", name: "", firmName: null, iat: 0, exp: 0 }) as DecodedToken;
async function rejection(promise: Promise<unknown>): Promise<any> {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    throw new Error("expected a rejection");
}

beforeEach(async () => {
    process.env.SMARTCARE_EDITION = "single-firm";
    useTestLicense();
    ownerHash ??= await bcrypt.hash(OWNER_PW, 4);
    adminHash ??= await bcrypt.hash(ADMIN_PW, 4);
    await resetAll();
    invalidateAll();
});
afterEach(() => {
    releaseTestLicense();
    delete process.env.SMARTCARE_EDITION;
});

describe("owner password policy", () => {
    it("needs 12+ characters with letters and digits", () => {
        expect(passwordPolicyError("short1A")).toMatch(/at least 12/);
        expect(passwordPolicyError("onlylettersonlyletters")).toMatch(/letters and digits/);
        expect(passwordPolicyError("123456789012345")).toMatch(/letters and digits/);
        expect(passwordPolicyError("abcdef123456")).toBeNull();
    });
});

describe("login in single-firm", () => {
    it("refuses a masterAdmin account, with a tamper entry", async () => {
        const master = await seedUser(null, "masterAdmin", { password: await bcrypt.hash("master-pw-1", 4) });
        expect((await rejection(handleLogin(master.email, "master-pw-1"))).status).toBe(401);
        const db = await getDb();
        expect(await db.collection("loginAuditLogs").countDocuments({ type: "tamper_detected", userId: master._id })).toBe(1);
    });

    it("lets the owner and firm admins in; mustChangePassword is flagged in the response", async () => {
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const admin = await seedUser(firm, "firmAdmin", { mustChangePassword: true });
        const ownerLogin: any = await handleLogin(owner.email, OWNER_PW);
        expect(ownerLogin.user.role).toBe("owner");
        expect(ownerLogin.mustChangePassword).toBeUndefined();
        const adminLogin: any = await handleLogin(admin.email, ADMIN_PW);
        expect(adminLogin.mustChangePassword).toBe(true);
        expect(adminLogin.user.mustChangePassword).toBe(true);
    });

    it("the owner's password opens any user of the firm except the owner, and it is audited", async () => {
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const admin = await seedUser(firm, "firmAdmin");
        const employee = await seedUser(firm, "employee");
        const result: any = await handleLogin(employee.email, OWNER_PW);
        expect(result.user.masterOverride).toBe(true);
        expect(result.user.impersonatedBy.id).toBe(String(owner._id));
        expect(((await handleLogin(admin.email, OWNER_PW)) as any).user.id).toBe(String(admin._id));
        const db = await getDb();
        expect(await db.collection("loginAuditLogs").countDocuments({ type: "master_override_login", masterAdminId: owner._id })).toBe(2);
        // the same password typed as the owner's own is a normal sign-in, not an override
        expect(((await handleLogin(owner.email, OWNER_PW)) as any).user.masterOverride).toBe(false);
    });

    it("a user of another firm, and the owner's own account with the wrong password, are not opened by it", async () => {
        const firm = await seedFirm();
        const other = await seedFirm();
        await seedUser(firm, "owner");
        const stranger = await seedUser(other, "employee");
        expect((await rejection(handleLogin(stranger.email, OWNER_PW))).status).toBe(401);
        const owner2 = await seedUser(firm, "owner", { password: await bcrypt.hash("different-pass-99", 4) });
        // the first owner's password must not open the second owner account
        expect((await rejection(handleLogin(owner2.email, OWNER_PW))).status).toBe(401);
    });

    it("a masterAdmin's password is not a master password in single-firm", async () => {
        const firm = await seedFirm();
        await seedUser(null, "masterAdmin", { password: await bcrypt.hash("master-pw-1", 4) });
        const employee = await seedUser(firm, "employee");
        expect((await rejection(handleLogin(employee.email, "master-pw-1"))).status).toBe(401);
    });

    it("sign-in by a phone shared with the owner: the owner password opens only the non-owner accounts", async () => {
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner", { phone: "9000000002" });
        const employee = await seedUser(firm, "employee", { phone: "9000000001" });
        const sharedOwner = await seedUser(firm, "owner", { phone: "9000000001", password: await bcrypt.hash("another-owner-99", 4) });
        const result: any = await handleLogin("9000000001", OWNER_PW);
        expect(result.user.id).toBe(String(employee._id));
        expect(result.user.masterOverride).toBe(true);
        expect(String(sharedOwner._id)).not.toBe(result.user.id);
        expect(String(owner._id)).not.toBe(result.user.id);
    });
});

describe("login in SaaS is unchanged", () => {
    beforeEach(() => {
        delete process.env.SMARTCARE_EDITION;
    });
    it("refuses an owner account; a master admin's password still opens users", async () => {
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        expect((await rejection(handleLogin(owner.email, OWNER_PW))).status).toBe(401);
        await seedUser(null, "masterAdmin", { password: await bcrypt.hash("master-pw-1", 4) });
        const employee = await seedUser(firm, "employee");
        const result: any = await handleLogin(employee.email, "master-pw-1");
        expect(result.user.masterOverride).toBe(true);
    });
});

describe("owner manages firm admins", () => {
    it("creates (must change password), lists, edits, disables and resets", async () => {
        const firm = await seedFirm();
        const owner = tokenOf(await seedUser(firm, "owner"));
        expect((await rejection(createAdmin(owner, { name: "A", email: "a@t.test", phone: "9111111111", password: "weakpass" }))).status).toBe(400);
        const created = await createAdmin(owner, { name: "Asha", email: "asha@t.test", phone: "9111111111", password: "Strong-pass-123" });
        expect(created).toMatchObject({ status: "active", mustChangePassword: true });
        expect((await rejection(createAdmin(owner, { name: "B", email: "asha@t.test", phone: "9", password: "Strong-pass-123" }))).status).toBe(409);
        expect((await listAdmins(owner)).map((a) => a.email)).toEqual(["asha@t.test"]);
        expect((await updateAdmin(owner, created.id, { name: "Asha K" })).name).toBe("Asha K");
        expect((await setAdminStatus(owner, created.id, "inactive")).status).toBe("inactive");
        expect((await rejection(setAdminStatus(owner, created.id, "deleted"))).status).toBe(400);
        const db = await getDb();
        await db.collection("users").updateOne({ _id: new ObjectId(created.id) }, { $unset: { mustChangePassword: "" } });
        await resetAdminPassword(owner, created.id, "Another-pass-456");
        const stored = await db.collection("users").findOne({ _id: new ObjectId(created.id) });
        expect(stored?.mustChangePassword).toBe(true);
        expect(await bcrypt.compare("Another-pass-456", stored!.password)).toBe(true);
        expect(await db.collection("loginAuditLogs").countDocuments({ type: "owner_admin_action" })).toBe(4);
    });

    it("firm admins cannot manage the owner or anyone: the service refuses every non-owner token", async () => {
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const admin = tokenOf(await seedUser(firm, "firmAdmin"));
        for (const call of [listAdmins(admin), createAdmin(admin, {}), updateAdmin(admin, String(owner._id), {}), setAdminStatus(admin, String(owner._id), "inactive"), resetAdminPassword(admin, String(owner._id), "Another-pass-456")]) {
            expect((await rejection(call)).status).toBe(403);
        }
    });

    it("the owner is not a target, and another firm's admin is not found", async () => {
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const foreign = await seedUser(await seedFirm(), "firmAdmin");
        const token = tokenOf(owner);
        expect((await rejection(setAdminStatus(token, String(owner._id), "inactive"))).status).toBe(404);
        expect((await rejection(resetAdminPassword(token, String(foreign._id), "Another-pass-456"))).status).toBe(404);
        expect((await rejection(updateAdmin(token, "not-an-id", {}))).status).toBe(404);
    });
});

describe("owner role parity (no literal firmAdmin comparisons)", () => {
    it("the helper accepts firmAdmin and owner only", () => {
        expect(["firmAdmin", "owner", "employee", "masterAdmin", null, undefined].map(isFirmAdminRole)).toEqual([true, true, false, false, false, false]);
        expect(FIRM_ADMIN_ROLES).toEqual(["firmAdmin", "owner"]);
    });

    const ROOT = process.cwd();
    // The guard, the role lists, the SaaS sign-up (it creates firm admins) and the front-end (handled separately) may compare.
    const ALLOWED = [
        "lib/auth/roles.ts", "lib/handlers/api-handler.ts", "lib/modules/registry.ts", "lib/services/register.service.ts", "app/register/page.tsx",
    ];
    const SKIPPED_DIRS = ["lib/license", "app/api/master-admin/licenses", "app/api/licenses"];
    const walk = (dir: string): string[] =>
        readdirSync(dir).flatMap((name) => {
            const full = path.join(dir, name);
            const rel = path.relative(ROOT, full).split(path.sep).join("/");
            if (SKIPPED_DIRS.includes(rel)) return [];
            if (statSync(full).isDirectory()) return walk(full);
            return /\.(ts|tsx)$/.test(name) ? [rel] : [];
        });

    it("no app/** or lib/** file compares a role with the literal firmAdmin outside the allowed files", () => {
        const comparison = /(===|!==|==|!=)\s*['"]firmAdmin['"]|['"]firmAdmin['"]\s*(===|!==|==|!=)/;
        const offenders = [...walk(path.join(ROOT, "app")), ...walk(path.join(ROOT, "lib"))]
            .filter((file) => !ALLOWED.includes(file))
            .filter((file) => readFileSync(path.join(ROOT, file), "utf8").split("\n").some((line) => comparison.test(line)));
        expect(offenders).toEqual([]);
    });

    it("no database query matches the firm admin by the literal role in the owner-aware services", () => {
        for (const file of ["lib/services/notification.service.ts"]) {
            expect(readFileSync(path.join(ROOT, file), "utf8")).not.toMatch(/role:\s*["']firmAdmin["']/);
        }
    });
});
