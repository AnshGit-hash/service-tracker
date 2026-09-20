/**
 * Scenario check for the on-site visit check-in (photos before work starts),
 * run against a THROWAWAY local MongoDB:
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=onsite_check \
 *     npx tsx scripts/check-onsite-visit.ts
 *
 * The native `canvas` module (PDF generation) isn't needed here, so it is stubbed.
 */
import Module from "module";
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
    if (request === "canvas") return { createCanvas: () => ({ getContext: () => ({}) }) };
    return origLoad.call(this, request, ...rest);
};
import { ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(uri)) {
    console.error("Refusing to run: MONGODB_URI must be a local mongod (this script wipes the database).");
    process.exit(2);
}
let failures = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`); if (!ok) failures++; };
const throwsWith = async (fn: () => Promise<unknown>, re: RegExp) => { try { await fn(); return false; } catch (e: any) { return re.test(e?.message ?? ""); } };

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const os = await import("../lib/services/onSiteRequest.service");
    const visit = await import("../lib/utils/on-site-visit");
    const { PUBLIC_URL_BASE } = await import("../lib/services/upload.service");
    const { db } = await connectToDatabase();
    await db.dropDatabase();

    const good = (name: string) => `${PUBLIC_URL_BASE}/onsite/${name}.jpg`;
    const ok3 = [{ kind: "serial", url: good("s") }, { kind: "product", url: good("p") }, { kind: "issue", url: good("i") }];

    // ---- photo validation (pure)
    const v = (p: unknown) => visit.validateVisitPhotos(p, PUBLIC_URL_BASE);
    check("valid: serial + product + issue", v(ok3).length === 3);
    check("extra 'other' photos are fine", v([...ok3, { kind: "other", url: good("o") }]).length === 4);
    check("no photos → error", await throwsWith(async () => v([]), /Upload the serial number/));
    check("missing issue photo names what is missing", await throwsWith(async () => v(ok3.slice(0, 2)), /issue/i));
    check("missing all three lists all three", await throwsWith(async () => v([{ kind: "other", url: good("o") }]), /serial number, product, issue/i));
    check("photo from another site is rejected", await throwsWith(async () => v([...ok3.slice(0, 2), { kind: "issue", url: "https://evil.example/x.jpg" }]), /not uploaded through the app/));
    check("photo from a different storage folder is rejected", await throwsWith(async () => v([...ok3.slice(0, 2), { kind: "issue", url: `${PUBLIC_URL_BASE}/bills/x.jpg` }]), /not uploaded through the app/));
    check("unknown kind is rejected", await throwsWith(async () => v([...ok3, { kind: "selfie", url: good("z") }]), /valid type/));
    check("more than 20 photos rejected", await throwsWith(async () => v(Array.from({ length: 21 }, () => ({ kind: "other", url: good("x") }))), /At most 20/));
    check("not an array is rejected", await throwsWith(async () => v("nope"), /Upload the serial number/));

    // ---- seed a firm with an employee, admin, two engineers
    const firmA = new ObjectId();
    const mk = (role: string, name: string, phone: string) => ({ _id: new ObjectId(), role, name, phone, email: `${name}@x.test`, status: "active", firmId: firmA, area: "N", pincode: "110001" });
    const admin = mk("firmAdmin", "admin", "9000000001"), emp = mk("employee", "emp", "9000000002"), engA = mk("engineer", "engA", "9000000003"), engB = mk("engineer", "engB", "9000000004");
    await db.collection("users").insertMany([admin, emp, engA, engB]);
    await db.collection("firms").insertOne({ _id: firmA, name: "Firm", enableWhatsApp: false });
    const act = (u: any) => ({ id: u._id.toString(), role: u.role, firmId: firmA.toString(), name: u.name });

    const mkJob = async (name: string) => {
        const created = await os.createOnSiteRequest(act(emp), { customerDetails: { name, phone: "9876543210", address: "12 Main St" }, productDetails: { name: "AC", problemDescription: "Not cooling" } });
        await os.assignEngineerToOnSiteRequest(created.id.toString(), act(admin), engA._id.toString());
        return created.id.toString();
    };
    const job = await mkJob("Rahul");
    const get = async (id: string) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) }) as any;
    const inbox = async (u: any) => (await db.collection("notifications").find({ recipientUserId: u._id }).toArray()).map((n) => n.title);

    // ---- who can check in
    check("employee can't check in", await throwsWith(() => os.checkInOnSiteRequest(job, act(emp), { photos: ok3 }), /Only the assigned engineer/));
    check("firm admin can't check in", await throwsWith(() => os.checkInOnSiteRequest(job, act(admin), { photos: ok3 }), /Only the assigned engineer/));
    check("an engineer the job isn't assigned to can't", await throwsWith(() => os.checkInOnSiteRequest(job, act(engB), { photos: ok3 }), /not assigned to you/));
    check("still assigned after those attempts", (await get(job)).status === "assigned" && !(await get(job)).visit);

    // ---- the old status route can no longer start work
    check("engineer can't jump assigned → work_in_progress by status", await throwsWith(() => os.updateOnSiteStatus(job, act(engA), "work_in_progress" as any), /Check in with the serial number/));
    check("'start travel' is gone for engineers", await throwsWith(() => os.updateOnSiteStatus(job, act(engA), "engineer_en_route" as any), /Invalid status transition/));
    check("bad photos don't start work", await throwsWith(() => os.checkInOnSiteRequest(job, act(engA), { photos: ok3.slice(0, 2) }), /issue/i) && (await get(job)).status === "assigned");

    // ---- a proper check-in
    await os.checkInOnSiteRequest(job, act(engA), { photos: [...ok3, { kind: "other", url: good("o") }], notes: "  Customer at home  " });
    const after = await get(job);
    check("check-in starts work", after.status === "work_in_progress");
    check("photos are stored with their kinds", after.visit?.photos.length === 4 && ["serial", "product", "issue", "other"].every((k) => after.visit.photos.some((p: any) => p.kind === k)));
    check("who and when are recorded, notes trimmed", after.visit?.checkedInByUserId?.toString() === engA._id.toString() && after.visit?.checkedInAt instanceof Date && after.visit?.notes === "Customer at home");
    check("a log entry is added", after.logs.some((l: any) => l.status === "work_in_progress" && l.metadata?.checkIn === true && l.metadata?.photoCount === 4));
    check("the ticket's creator is told; the engineer is not", (await inbox(emp)).includes("Ticket work started") && !(await inbox(engA)).includes("Ticket work started"));
    check("a second check-in is refused", await throwsWith(() => os.checkInOnSiteRequest(job, act(engA), { photos: ok3 }), /already started/));
    check("the visit comes back with the ticket list", ((await os.getOnSiteRequestsForActor(act(engA))) as any[]).find((r) => r._id.toString() === job)?.visit?.photos?.length === 4);

    // ---- hold / resume still work for the engineer
    await os.updateOnSiteStatus(job, act(engA), "on_hold" as any, "waiting", "waiting");
    await os.updateOnSiteStatus(job, act(engA), "work_in_progress" as any);
    check("hold and resume still work", (await get(job)).status === "work_in_progress");

    // ---- putting a job on hold always needs a reason
    const holdJob = await mkJob("Hold");
    await os.checkInOnSiteRequest(holdJob, act(engA), { photos: ok3 });
    for (const [label, args] of [["no reason", [undefined, undefined]], ["blank reason", ["   ", "  "]], ["a two-letter reason", ["ok", "ok"]]] as const) {
        check(`hold with ${label} is refused and changes nothing`, (await throwsWith(() => os.updateOnSiteStatus(holdJob, act(engA), "on_hold" as any, args[0], args[1]), /reason for putting the job on hold/)) && (await get(holdJob)).status === "work_in_progress");
    }
    check("the refusal is a 'fixable' error (400), not a crash", await (async () => { try { await os.updateOnSiteStatus(holdJob, act(engA), "on_hold" as any); return false; } catch (e: any) { return e?.constructor?.name === "OnSiteFlowError"; } })());
    await os.updateOnSiteStatus(holdJob, act(engA), "on_hold" as any, undefined, "  Waiting for the customer to return  ");
    const held = await get(holdJob);
    check("hold with a reason works; it is trimmed, stored and logged", held.status === "on_hold" && held.closureDetails.holdReason === "Waiting for the customer to return" && held.logs.some((l: any) => l.status === "on_hold" && l.metadata?.holdReason === "Waiting for the customer to return"));
    check("the ticket's creator is told why", (await inbox(emp)).some((t) => t === "Ticket put on hold"), JSON.stringify(await inbox(emp)));
    check("the reason is in the notification text", (await db.collection("notifications").find({ recipientUserId: emp._id, title: "Ticket put on hold" }).toArray()).some((n) => String(n.message).includes("Waiting for the customer to return")));
    await os.updateOnSiteStatus(holdJob, act(engA), "work_in_progress" as any);
    await os.updateOnSiteStatus(holdJob, act(admin), "on_hold" as any, "Customer asked to reschedule");
    check("notes work as the reason too, and the office needs one as well", (await get(holdJob)).closureDetails.holdReason === "Customer asked to reschedule" && await throwsWith(async () => { await os.updateOnSiteStatus(holdJob, act(admin), "work_in_progress" as any); await os.updateOnSiteStatus(holdJob, act(admin), "on_hold" as any); }, /reason for putting the job on hold/));
    check("other status changes still need no reason", (await os.updateOnSiteStatus(holdJob, act(admin), "work_in_progress" as any)) === true);

    // ---- tickets already 'en route' from before can still be checked in
    const legacy = await mkJob("Legacy");
    await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(legacy) }, { $set: { status: "engineer_en_route" } });
    check("legacy en-route ticket: work can't start by status either", await throwsWith(() => os.updateOnSiteStatus(legacy, act(engA), "work_in_progress" as any), /Check in/));
    await os.checkInOnSiteRequest(legacy, act(engA), { photos: ok3 });
    check("legacy en-route ticket: check-in works", (await get(legacy)).status === "work_in_progress");

    // ---- can't check in to a closed / unassigned ticket
    const open = (await os.createOnSiteRequest(act(emp), { customerDetails: { name: "N", phone: "9876543210", address: "x" }, productDetails: { name: "AC", problemDescription: "x" } })).id.toString();
    check("unassigned ticket can't be checked in", await throwsWith(() => os.checkInOnSiteRequest(open, act(engA), { photos: ok3 }), /not assigned to you/));
    await db.collection("onSiteRequests").updateOne({ _id: new ObjectId(legacy) }, { $set: { status: "closed" } });
    check("closed ticket can't be checked in", await throwsWith(() => os.checkInOnSiteRequest(legacy, act(engA), { photos: ok3 }), /can't be started|already/));

    // ---- the office can still set statuses (override) as before
    const office = await mkJob("Office");
    await os.updateOnSiteStatus(office, act(admin), "work_in_progress" as any);
    check("firm admin can still override status", (await get(office)).status === "work_in_progress");

    // ---- two check-ins at the same moment: only one wins
    const race = await mkJob("Race");
    const results = await Promise.allSettled([os.checkInOnSiteRequest(race, act(engA), { photos: ok3 }), os.checkInOnSiteRequest(race, act(engA), { photos: ok3 })]);
    check("double-tap: exactly one check-in succeeds", results.filter((r) => r.status === "fulfilled").length === 1 && (await get(race)).logs.filter((l: any) => l.metadata?.checkIn).length === 1);

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll on-site visit checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
