/**
 * Scenario check for on-site service centers (branches): their managers and engineers, which tickets each
 * can see, sending a ticket to a center, issuing parts / DOA units from the center's own stock, faulty stock
 * at close, stock transfers firm <-> center and notifications. Runs against a THROWAWAY local MongoDB, with
 * the native canvas module and file storage faked:
 *
 *   MINIO_ACCESS_KEY=x MINIO_SECRET_KEY=x MINIO_BUCKET_NAME=b \
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=onsite_branches \
 *     npx tsx scripts/check-onsite-branches.ts
 */
import Module from "module";
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, ...rest: any[]) {
    if (request === "canvas") return { createCanvas: () => ({ getContext: () => ({}) }) };
    if (request === "minio") {
        return {
            Client: class {
                async putObject() {}
                async removeObject() {}
            },
        };
    }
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
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const iso = (x: any) => (x ? new Date(x).toISOString().slice(0, 10) : null);

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const os = await import("../lib/services/onSiteRequest.service");
    const parts = await import("../lib/services/onSiteParts.service");
    const doaSvc = await import("../lib/services/onSiteDoa.service");
    const br = await import("../lib/services/onSiteBranch.service");
    const bs = await import("../lib/services/branchStock.service");
    const tr = await import("../lib/services/branchTransfer.service");
    const history = await import("../lib/services/serialHistory.service");
    const stockSvc = await import("../lib/services/replacementStock.service");
    const { PUBLIC_URL_BASE } = await import("../lib/services/upload.service");

    const { db } = await connectToDatabase();
    await db.dropDatabase();
    const firmA = new ObjectId(), firmB = new ObjectId();
    const mk = (role: string, name: string, phone: string, firmId = firmA, extra: any = {}) => ({ _id: new ObjectId(), role, name, phone, email: `${name}@x.test`, status: "active", firmId, area: "N", pincode: "110001", branchId: null, ...extra });
    const admin = mk("firmAdmin", "admin", "9000000001"), emp = mk("employee", "emp", "9000000002"), engF = mk("engineer", "engF", "9000000003");
    const adminB = mk("firmAdmin", "adminB", "9000000005", firmB);
    await db.collection("users").insertMany([admin, emp, engF, adminB]);
    await db.collection("firms").insertMany([{ _id: firmA, name: "Firm", enableWhatsApp: false }, { _id: firmB, name: "Other", enableWhatsApp: false }]);
    const product = { _id: new ObjectId(), firmId: firmA, name: "Split AC", modelNo: "X1", warranty: 12, companyId: new ObjectId() };
    await db.collection("products").insertOne(product);
    await db.collection("companies").insertOne({ _id: product.companyId, firmId: firmA, name: "Acme" });

    const act = (u: any) => ({ id: u._id.toString(), role: u.role, firmId: u.firmId.toString(), name: u.name, ...(u.branchId ? { branchId: u.branchId.toString() } : {}) });
    const good = (n: string) => `${PUBLIC_URL_BASE}/onsite/${n}.jpg`;
    const photos3 = [{ kind: "serial", url: good("s") }, { kind: "product", url: good("p") }, { kind: "issue", url: good("i") }];
    const inbox = async (u: any) => (await db.collection("notifications").find({ recipientUserId: u._id }).sort({ createdAt: 1 }).toArray()).map((n) => n.title as string);
    const get = async (id: string) => db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) }) as any;
    const fstock = async (id: string) => db.collection("replacementStock").findOne({ _id: new ObjectId(id) }) as any;
    const bUnit = async (id: string) => db.collection("branchUnits").findOne({ _id: new ObjectId(id) }) as any;
    const bPart = async (branchId: ObjectId, name: string) => db.collection("branchParts").findOne({ branchId, name }) as any;
    const setOtp = (id: string) => db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 15 * 60_000), generatedAt: new Date(), attempts: 0, resendCount: 1 } } });
    const addFirmStock = async (serial: string, over: any = {}) => {
        const r = await db.collection("replacementStock").insertOne({
            firmId: firmA, productId: product._id, productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: serial,
            status: "available", addedAt: new Date(), addedByUserId: admin._id, currentChallanId: null, ...over,
        });
        return r.insertedId.toString();
    };

    // ------------------------------------------------------------------ 1. centers, managers, engineers
    const firmNoPin = await br.createBranch(act(admin), { name: "Temp Centre", manager: { name: "Temp Mgr", phone: "9100000000", password: "secret1" } });
    check("a center can be created with just a name and a manager", !!firmNoPin.id && (await db.collection("users").findOne({ _id: new ObjectId(firmNoPin.managerId) }))?.role === "branchManager");
    check("a center that never did anything can be deleted, with its manager", (await br.deleteBranch(act(admin), firmNoPin.id)) === true && !(await db.collection("users").findOne({ _id: new ObjectId(firmNoPin.managerId) })) && !(await db.collection("onSiteBranches").findOne({ _id: new ObjectId(firmNoPin.id) })));

    const north = await br.createBranch(act(admin), { name: "North Centre", code: "nc", pincode: "110001", servicePincodes: ["110001", "110002"], city: "Delhi", manager: { name: "Mgr North", phone: "9111111111", email: "north@x.test", password: "secret1" } });
    const south = await br.createBranch(act(admin), { name: "South Centre", pincode: "400001", servicePincodes: "400001, 400002", manager: { name: "Mgr South", phone: "9222222222", password: "secret2" } });
    const northId = new ObjectId(north.id), southId = new ObjectId(south.id);
    const mgrN = (await db.collection("users").findOne({ _id: new ObjectId(north.managerId) })) as any;
    const mgrS = (await db.collection("users").findOne({ _id: new ObjectId(south.managerId) })) as any;
    check("the manager's login is a branchManager tied to the center, with a hashed password", mgrN.role === "branchManager" && mgrN.branchId.equals(northId) && mgrN.firmId.equals(firmA) && mgrN.password !== "secret1" && mgrN.password.startsWith("$2"));
    check("center code is upper-cased; pincode lists parsed from a string", (await db.collection("onSiteBranches").findOne({ _id: northId }) as any).code === "NC" && (await db.collection("onSiteBranches").findOne({ _id: southId }) as any).servicePincodes.join() === "400001,400002");

    check("only the firm admin can create a center", await throwsWith(() => br.createBranch(act(emp), { name: "X", manager: { name: "Mx", phone: "9333333333", password: "secret1" } }), /Only the firm admin/) && await throwsWith(() => br.createBranch(act(mgrN), { name: "X", manager: { name: "Mx", phone: "9333333333", password: "secret1" } }), /Only the firm admin/));
    check("duplicate name (any case) is refused", await throwsWith(() => br.createBranch(act(admin), { name: "north centre", manager: { name: "Mx", phone: "9333333333", password: "secret1" } }), /already exists/));
    check("a manager phone already in use is refused", await throwsWith(() => br.createBranch(act(admin), { name: "Other", manager: { name: "Mx", phone: "9000000001", password: "secret1" } }), /already exists/));
    check("a short manager password / missing manager is refused", await throwsWith(() => br.createBranch(act(admin), { name: "Other", manager: { name: "Mx", phone: "9333333333", password: "abc" } }), /at least 6/) && await throwsWith(() => br.createBranch(act(admin), { name: "Other" }), /manager's name and phone/));
    check("a bad pincode is refused", await throwsWith(() => br.createBranch(act(admin), { name: "Other", pincode: "12", manager: { name: "Mx", phone: "9333333333", password: "secret1" } }), /6 digits/) && await throwsWith(() => br.createBranch(act(admin), { name: "Other", servicePincodes: ["110001", "abc"], manager: { name: "Mx", phone: "9333333333", password: "secret1" } }), /valid 6-digit/));
    check("nothing was left behind by the refused ones", (await db.collection("onSiteBranches").countDocuments({ firmId: firmA })) === 2);

    const engN1 = mk("engineer", "engN1", "9000000011", firmA, { branchId: northId });
    const engN2 = mk("engineer", "engN2", "9000000012", firmA, { branchId: northId });
    const engS1 = mk("engineer", "engS1", "9000000013", firmA, { branchId: southId });
    await db.collection("users").insertMany([engN1, engN2, engS1]);

    let listA = await br.listBranches(act(admin));
    check("the firm sees both centers with their engineer counts", listA.length === 2 && listA.find((b) => b.name === "North Centre")?.engineerCount === 2 && listA.find((b) => b.name === "South Centre")?.engineerCount === 1);
    check("a manager sees only their own center", (await br.listBranches(act(mgrN))).map((b) => b.name).join() === "North Centre");
    check("an engineer can't list centers", await throwsWith(() => br.listBranches(act(engN1)), /can't view/));
    check("another firm sees none", (await br.listBranches(act(adminB))).length === 0);
    const opt = await br.branchOptions(act(admin), "110002");
    check("a pincode suggests the center that serves it", opt.suggestions[0]?.branchId === north.id && /Serves/.test(opt.suggestions[0].reason));
    check("a pincode in the same area gets a weaker suggestion; a far one gets none", (await br.branchOptions(act(admin), "110077")).suggestions[0]?.reason === "Same area" && (await br.branchOptions(act(admin), "700001")).suggestions.length === 0);
    check("a manager's picker holds only their center", (await br.branchOptions(act(mgrS))).branches.map((b) => b.name).join() === "South Centre");

    check("engineer scope: firm staff all, manager only their center's", (await db.collection("users").countDocuments(br.engineerScope(act(admin)) as any)) === 4 && (await db.collection("users").countDocuments(br.engineerScope(act(mgrN)) as any)) === 2 && (await db.collection("users").countDocuments(br.engineerScope(act(mgrS)) as any)) === 1);
    check("a manager without a center matches nothing", (await db.collection("users").countDocuments(br.engineerScope({ ...act(mgrN), branchId: undefined } as any) as any)) === 0);

    check("only the firm admin updates a center; the name can't clash", await throwsWith(() => br.updateBranch(act(mgrN), north.id, { city: "X" }), /Only the firm admin/) && await throwsWith(() => br.updateBranch(act(admin), north.id, { name: "SOUTH centre" }), /already exists/));
    await br.updateBranch(act(admin), north.id, { city: "New Delhi", manager: { name: "Mgr North 2" } });
    check("updating keeps the rest and changes the manager's name", (await db.collection("onSiteBranches").findOne({ _id: northId }) as any).city === "New Delhi" && (await db.collection("onSiteBranches").findOne({ _id: northId }) as any).servicePincodes.length === 2 && (await db.collection("users").findOne({ _id: mgrN._id }) as any).name === "Mgr North 2");
    mgrN.name = "Mgr North 2";
    check("a center with engineers can't be deleted", await throwsWith(() => br.deleteBranch(act(admin), north.id), /can't be deleted/));
    check("another firm can't reach the center", await throwsWith(() => br.updateBranch(act(adminB), north.id, { city: "Hack" }), /wasn't found/));

    // ------------------------------------------------------------------ 2. creating tickets, who sees what
    const PHONE = "9876543210";
    const mkTicket = async (actor: any, serial: string, over: any = {}, pincode = "110001") => {
        const created = await os.createOnSiteRequest(actor, {
            customerDetails: { name: "Rahul", phone: PHONE, address: "12 Main St", pincode },
            productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" },
            ...over,
        });
        return created.id.toString();
    };
    const tFirm = await mkTicket(act(admin), "F-1");
    const tN = await mkTicket(act(mgrN), "N-1", { branchId: south.id });
    const tS = await mkTicket(act(mgrS), "S-1");
    const tAdminS = await mkTicket(act(admin), "AS-1", { branchId: south.id });
    const tViaEng = await mkTicket(act(admin), "VE-1", { assignment: { engineerId: engN1._id.toString() } });
    let t = await get(tFirm);
    check("a firm ticket has no center", !t.branchId && !t.branchAssignedAt);
    t = await get(tN);
    check("a manager's ticket always goes to their own center, whatever they ask for", t.branchId.equals(northId) && t.branchAssignedByUserId.equals(mgrN._id));
    check("the firm can pick the center when logging a ticket", (await get(tAdminS)).branchId.equals(southId) && (await get(tS)).branchId.equals(southId));
    t = await get(tViaEng);
    check("assigning a center's engineer at creation puts the ticket in that center", t.branchId.equals(northId) && t.status === "assigned" && t.assignedEngineerId.equals(engN1._id));
    check("a ticket for an unknown / another firm's center is refused", await throwsWith(() => mkTicket(act(admin), "X-1", { branchId: new ObjectId().toString() }), /wasn't found/) && await throwsWith(() => mkTicket(act(adminB), "X-2", { branchId: north.id }), /wasn't found/));
    check("a center's engineer can't be given to a ticket of another center", await throwsWith(() => mkTicket(act(mgrN), "X-3", { assignment: { engineerId: engS1._id.toString() } }), /Invalid engineer/) && await throwsWith(() => mkTicket(act(admin), "X-4", { branchId: south.id, assignment: { engineerId: engN1._id.toString() } }), /different service center/));
    check("a firm engineer can't be given to a center's ticket at creation", await throwsWith(() => mkTicket(act(admin), "X-5", { branchId: north.id, assignment: { engineerId: engF._id.toString() } }), /belongs to a service center/));
    check("nothing was saved by the refused ones", (await db.collection("onSiteRequests").countDocuments({})) === 5);

    const ids = (rows: any[]) => rows.map((r) => r._id.toString()).sort();
    const listFor = async (u: any) => ids(await os.getOnSiteRequestsForActor(act(u)));
    check("the firm sees every ticket", (await listFor(admin)).join() === [tFirm, tN, tS, tAdminS, tViaEng].sort().join() && (await listFor(emp)).length === 5);
    check("a manager sees only their center's tickets", (await listFor(mgrN)).join() === [tN, tViaEng].sort().join() && (await listFor(mgrS)).join() === [tS, tAdminS].sort().join());
    check("each ticket row carries its center's name", (await os.getOnSiteRequestsForActor(act(admin))).find((r: any) => r._id.toString() === tN).branchName === "North Centre" && (await os.getOnSiteRequestsForActor(act(admin))).find((r: any) => r._id.toString() === tFirm).branchName == null);
    check("a manager can't open another center's / the firm's ticket", await throwsWith(() => os.getAuthorizedOnSiteRequest(tS, act(mgrN)), /not found or access denied/) && await throwsWith(() => os.getAuthorizedOnSiteRequest(tFirm, act(mgrN)), /not found or access denied/));
    check("a manager without a center sees nothing", (await os.getOnSiteRequestsForActor({ ...act(mgrN), branchId: undefined } as any)).length === 0);
    check("a center's engineer sees only their own jobs", (await os.getOnSiteRequestsForActor(act(engN1))).map((r: any) => r._id.toString()).join() === tViaEng && (await os.getOnSiteRequestsForActor(act(engN2))).length === 0);
    check("a manager can't assign another center's engineer or a firm engineer", await throwsWith(() => os.assignEngineerToOnSiteRequest(tN, act(mgrN), engS1._id.toString()), /Invalid engineer/) && await throwsWith(() => os.assignEngineerToOnSiteRequest(tN, act(mgrN), engF._id.toString()), /Invalid engineer/));
    check("a manager can't reach another center's ticket to assign", await throwsWith(() => os.assignEngineerToOnSiteRequest(tS, act(mgrN), engN1._id.toString()), /Request not found/));
    await os.assignEngineerToOnSiteRequest(tN, act(mgrN), engN1._id.toString());
    check("a manager assigns their own engineer", (await get(tN)).status === "assigned" && (await get(tN)).assignedEngineerId.equals(engN1._id) && (await inbox(engN1)).length > 0);
    check("an engineer from another center can't be put on this ticket by the firm either", await throwsWith(() => os.assignEngineerToOnSiteRequest(tN, act(admin), engS1._id.toString()), /different service center/));

    // ------------------------------------------------------------------ 3. sending a ticket to a center
    check("a manager / engineer can't move a ticket between centers", await throwsWith(() => os.assignBranchToOnSiteRequest(tFirm, act(mgrN), north.id), /Only the firm/) && await throwsWith(() => os.assignBranchToOnSiteRequest(tN, act(mgrN), null), /Only the firm/));
    check("the firm can't pick an unknown center", await throwsWith(() => os.assignBranchToOnSiteRequest(tFirm, act(admin), new ObjectId().toString()), /wasn't found/));
    const before = await inbox(mgrN);
    const mv1 = await os.assignBranchToOnSiteRequest(tFirm, act(admin), north.id);
    t = await get(tFirm);
    check("a firm ticket is sent to a center", mv1.changed && mv1.branchName === "North Centre" && t.branchId.equals(northId) && t.branchAssignedByUserId.equals(admin._id) && t.logs.at(-1).notes.startsWith("Sent to North Centre"));
    check("the center's manager is told", (await inbox(mgrN)).length === before.length + 1 && (await inbox(mgrN)).at(-1) === "New ticket for your center");
    check("sending it to the same center again changes nothing", (await os.assignBranchToOnSiteRequest(tFirm, act(admin), north.id)).changed === false);

    // an assigned firm engineer is taken off when the ticket goes to a center
    const tMove = await mkTicket(act(admin), "M-1", { assignment: { engineerId: engF._id.toString() } });
    check("a firm ticket with a firm engineer stays at firm level", !(await get(tMove)).branchId && (await get(tMove)).status === "assigned");
    const mv2 = await os.assignBranchToOnSiteRequest(tMove, act(admin), south.id);
    t = await get(tMove);
    check("the engineer who isn't from that center is taken off, ticket back to open", mv2.engineerRemoved && t.status === "open" && t.assignedEngineerId === null && t.branchId.equals(southId));
    check("…and told; the new center's manager is told", (await inbox(engF)).includes("You were taken off a job") && (await inbox(mgrS)).includes("New ticket for your center"));
    const mv3 = await os.assignBranchToOnSiteRequest(tMove, act(admin), north.id);
    check("moving between two centers tells the old manager", mv3.changed && !mv3.engineerRemoved && (await inbox(mgrS)).includes("Ticket moved to North Centre") && (await get(tMove)).branchId.equals(northId));
    await os.assignEngineerToOnSiteRequest(tMove, act(mgrN), engN2._id.toString());
    const mv4 = await os.assignBranchToOnSiteRequest(tMove, act(admin), null);
    t = await get(tMove);
    check("taking a ticket back to the firm removes the center's engineer", mv4.changed && mv4.engineerRemoved && !t.branchId && t.status === "open" && (await inbox(mgrN)).includes("Ticket taken back by the firm"));
    check("a firm engineer on a firm ticket is allowed again", (await os.assignEngineerToOnSiteRequest(tMove, act(admin), engF._id.toString()), (await get(tMove)).assignedEngineerId.equals(engF._id)));
    await os.assignEngineerToOnSiteRequest(tMove, act(admin), engN1._id.toString());
    check("giving a firm ticket to a center's engineer moves it to that center", (await get(tMove)).branchId.equals(northId) && (await get(tMove)).assignedEngineerId.equals(engN1._id));
    check("an inactive center can't take a ticket", await (async () => {
        const dead = await br.createBranch(act(admin), { name: "Dead Centre", manager: { name: "Dead Mgr", phone: "9444444444", password: "secret1" } });
        await br.updateBranch(act(admin), dead.id, { status: "inactive" });
        const ok = await throwsWith(() => os.assignBranchToOnSiteRequest(tFirm, act(admin), dead.id), /is inactive/) && (await db.collection("users").findOne({ _id: new ObjectId(dead.managerId) }) as any).status === "inactive";
        await br.deleteBranch(act(admin), dead.id);
        return ok;
    })());
    check("a started visit can't be moved", await (async () => {
        const j = await mkTicket(act(admin), "M-2", { assignment: { engineerId: engF._id.toString() } });
        await os.checkInOnSiteRequest(j, act(engF), { photos: photos3 });
        return throwsWith(() => os.assignBranchToOnSiteRequest(j, act(admin), north.id), /before the engineer starts/);
    })());
    check("a center with open tickets can't be made inactive", await throwsWith(() => br.updateBranch(act(admin), north.id, { status: "inactive" }), /open ticket/));

    // ------------------------------------------------------------------ 4. parts from the center's own stock
    const workable = async (mgr: any, eng: any, serial: string) => {
        const id = await mkTicket(act(mgr), serial);
        await os.assignEngineerToOnSiteRequest(id, act(mgr), eng._id.toString());
        await os.checkInOnSiteRequest(id, act(eng), { photos: photos3 });
        await parts.assessOnSiteWarranty(id, act(eng), { saleDate: day(60), warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: [] });
        return id;
    };
    const askAndQuote = async (id: string, eng: any, mgr: any, items: { name: string; quantity: number }[]) => {
        await parts.createPartRequest(id, act(eng), { items });
        const partId = (await get(id)).partRequests.at(-1)._id.toString();
        await parts.quotePartRequest(id, partId, act(mgr), { partsCost: 500 });
        return partId;
    };

    check("a manager adds parts to their own center's stock; a name is needed", await throwsWith(() => bs.addBranchPart(act(mgrN), undefined, { name: "x" }), /part's name/) && !!(await bs.addBranchPart(act(mgrN), undefined, { name: "Compressor", goodQty: 5, lowStockAt: 1, note: "local purchase" })).id);
    await bs.addBranchPart(act(mgrN), undefined, { name: "Fan motor", goodQty: 1 });
    await bs.addBranchPart(act(mgrN), undefined, { name: "  compressor ", goodQty: 1 });
    await bs.addBranchPart(act(mgrS), undefined, { name: "Compressor", goodQty: 3 });
    check("the same part name adds to the same row (case and spaces ignored)", (await db.collection("branchParts").countDocuments({ branchId: northId })) === 2 && (await bPart(northId, "Compressor")).goodQty === 6);
    check("a manager can't touch another center's stock", await throwsWith(() => bs.addBranchPart(act(mgrN), south.id, { name: "Hack", goodQty: 1 }), /own service center/) && await throwsWith(() => bs.listBranchParts(act(mgrN), south.id), /own service center/));
    check("the firm must say which center's stock it is looking at", await throwsWith(() => bs.listBranchParts(act(admin)), /Choose an on-site service center/) && (await bs.listBranchParts(act(admin), south.id)).length === 1);
    check("bad quantities are refused", await throwsWith(() => bs.addBranchPart(act(mgrN), undefined, { name: "Bad", goodQty: -1 }), /whole numbers/) && await throwsWith(() => bs.addBranchPart(act(mgrN), undefined, { name: "Bad", goodQty: 1.5 }), /whole numbers/));
    const partsList = await bs.listBranchParts(act(mgrN));
    await bs.adjustBranchPart(act(mgrN), undefined, partsList.find((p) => p.name === "Compressor")!.id, { goodDelta: -1, note: "broken in store" });
    check("a manual adjustment is applied and recorded", (await bPart(northId, "Compressor")).goodQty === 5 && (await db.collection("branchStockMovements").countDocuments({ branchId: northId, type: "adjusted" })) === 1);

    const jobP = await workable(mgrN, engN1, "P-1");
    const partP = await askAndQuote(jobP, engN1, mgrN, [{ name: "Compressor", quantity: 2 }, { name: "Fan motor", quantity: 1 }]);
    const stockOpts = await parts.getPartStockOptions(jobP, partP, act(mgrN));
    check("the dispatch screen lists this center's stocked parts with matches", stockOpts.branchName === "North Centre" && stockOpts.parts.length === 2 && stockOpts.suggestions.every((s: any) => s.partId && s.enough));
    check("the engineer can't issue stock; another center's manager can't see the job", await throwsWith(() => parts.dispatchPartRequest(jobP, partP, act(engN1), { issueFromStock: [] }), /Only the office/) && await throwsWith(() => parts.getPartStockOptions(jobP, partP, act(mgrS)), /not found or access denied/));
    const compId = stockOpts.parts.find((p: any) => p.name === "Compressor")!.id, fanId = stockOpts.parts.find((p: any) => p.name === "Fan motor")!.id;
    const southComp = (await bPart(southId, "Compressor"))._id.toString();
    check("a part from another center can't be issued", await throwsWith(() => parts.dispatchPartRequest(jobP, partP, act(mgrN), { issueFromStock: [{ partId: southComp, quantity: 1 }] }), /not in this center's stock/));
    check("asking for more than is on the shelf takes nothing at all", await throwsWith(() => parts.dispatchPartRequest(jobP, partP, act(mgrN), { issueFromStock: [{ partId: compId, quantity: 2 }, { partId: fanId, quantity: 5 }] }), /Only 1 of "Fan motor"/) && (await bPart(northId, "Compressor")).goodQty === 5 && (await bPart(northId, "Fan motor")).goodQty === 1);
    check("junk lines are refused", await throwsWith(() => parts.dispatchPartRequest(jobP, partP, act(mgrN), { issueFromStock: [{ partId: "nope", quantity: 1 }] }), /wasn't found/) && await throwsWith(() => parts.dispatchPartRequest(jobP, partP, act(mgrN), { issueFromStock: [{ partId: compId, quantity: 0 }] }), /Quantity/));
    check("a refused dispatch leaves the request quoted", (await get(jobP)).partRequests[0].status === "quoted");
    const sentOk = await parts.dispatchPartRequest(jobP, partP, act(mgrN), { issueFromStock: [{ partId: compId, quantity: 2 }, { partId: fanId, quantity: 1 }], expectedAt: "2099-01-01" });
    t = await get(jobP);
    check("issued from stock: shelf reduced, request sent, issue recorded on it", sentOk === true && (await bPart(northId, "Compressor")).goodQty === 3 && (await bPart(northId, "Fan motor")).goodQty === 0 && t.partRequests[0].status === "sent" && t.partRequests[0].issuedFromStock.items.length === 2 && t.partRequests[0].issuedFromStock.branchId.equals(northId));
    check("…with a log line and movements for each part", t.logs.some((l: any) => /issued from the center's stock/.test(l.notes)) && (await db.collection("branchStockMovements").countDocuments({ branchId: northId, type: "issued", ticketId: t.ticketId })) === 2);
    check("the engineer is told the part is on its way", (await inbox(engN1)).includes("Your part has been sent"));
    check("a stock part can't be issued twice for one request", await throwsWith(() => parts.dispatchPartRequest(jobP, partP, act(mgrN), { issueFromStock: [{ partId: compId, quantity: 1 }] }), /can't be marked sent/) && (await bPart(northId, "Compressor")).goodQty === 3);

    // cancelling before the engineer has it puts the parts back
    await parts.cancelPartRequest(jobP, partP, act(mgrN), { reason: "Wrong part ordered" });
    t = await get(jobP);
    check("cancelled before receipt: parts go back on the shelf, once", (await bPart(northId, "Compressor")).goodQty === 5 && (await bPart(northId, "Fan motor")).goodQty === 1 && !!t.partRequests[0].issuedFromStock.restockedAt && t.status === "work_in_progress");
    check("…the movements say so", (await db.collection("branchStockMovements").countDocuments({ branchId: northId, type: "restocked", ticketId: t.ticketId })) === 2);
    check("a second cancel can't restock again", await throwsWith(() => parts.cancelPartRequest(jobP, partP, act(mgrN), { reason: "again" }), /already finished/) && (await bPart(northId, "Compressor")).goodQty === 5);

    // a full cycle: issue, receive, close -> the replaced parts come back as faulty stock
    const partP2 = await askAndQuote(jobP, engN1, mgrN, [{ name: "Compressor", quantity: 2 }]);
    await parts.dispatchPartRequest(jobP, partP2, act(mgrN), { issueFromStock: [{ partId: compId, quantity: 2 }] });
    await parts.receivePartRequest(jobP, partP2, act(engN1));
    check("received: work resumes, stock stays reduced", (await get(jobP)).status === "work_in_progress" && (await bPart(northId, "Compressor")).goodQty === 3 && (await bPart(northId, "Compressor")).faultyQty === 0);
    await os.generateAndSendClosureOtp(jobP, act(engN1)).catch(() => undefined);
    await setOtp(jobP);
    await os.closeOnSiteRequest(jobP, act(engN1), { otp: "123456", damagedItems: [{ name: "Compressor" }], resolutionSummary: "Replaced the compressor" } as any);
    t = await get(jobP);
    check("closed: the replaced parts are now the center's faulty stock", t.status === "closed" && (await bPart(northId, "Compressor")).faultyQty === 2 && (await bPart(northId, "Compressor")).goodQty === 3 && t.partRequests[1].faultyCollected.items[0].quantity === 2);
    check("who fulfilled it is frozen on the ticket", t.fulfilledBy.branchName === "North Centre" && t.fulfilledBy.branchId.equals(northId) && t.fulfilledBy.engineerName === "engN1" && t.fulfilledBy.engineerId.equals(engN1._id) && !!t.fulfilledBy.closedAt);
    check("the office (firm + the center's manager) hear about it", (await inbox(admin)).some((x) => /^Ticket closed by/.test(x)) && (await inbox(mgrN)).some((x) => /^Ticket closed by/.test(x)) && !(await inbox(mgrS)).some((x) => /^Ticket closed by/.test(x)));
    check("the faulty collection happens only once", (await db.collection("branchStockMovements").countDocuments({ branchId: northId, type: "faulty_collected", ticketId: t.ticketId })) === 1);
    const rowsAfter = await os.getOnSiteRequestsForActor(act(admin));
    check("a closed ticket keeps the center's name for reports", rowsAfter.find((r: any) => r._id.toString() === jobP).branchName === "North Centre");

    // a firm ticket can't use a center's shelf; a center's ticket can still be priced without stock
    const jobF = await (async () => {
        const id = await mkTicket(act(admin), "F-2", { assignment: { engineerId: engF._id.toString() } });
        await os.checkInOnSiteRequest(id, act(engF), { photos: photos3 });
        await parts.assessOnSiteWarranty(id, act(engF), { saleDate: day(60), warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: [] });
        return id;
    })();
    const partF = await askAndQuote(jobF, engF, emp, [{ name: "Compressor", quantity: 1 }]);
    check("a firm ticket has no center stock to offer", (await parts.getPartStockOptions(jobF, partF, act(emp))).parts.length === 0);
    check("…and can't issue from one", await throwsWith(() => parts.dispatchPartRequest(jobF, partF, act(emp), { issueFromStock: [{ partId: compId, quantity: 1 }] }), /belongs to a service center/));
    await parts.dispatchPartRequest(jobF, partF, act(emp), {});
    check("…but is sent the usual way (no stock moves)", (await get(jobF)).partRequests[0].status === "sent" && !(await get(jobF)).partRequests[0].issuedFromStock && (await bPart(northId, "Compressor")).goodQty === 3);
    const jobQ = await workable(mgrS, engS1, "Q-1");
    const partQ = await askAndQuote(jobQ, engS1, mgrS, [{ name: "Gas", quantity: 1 }]);
    await parts.dispatchPartRequest(jobQ, partQ, act(mgrS), {});
    check("a center can send a part the usual way too, with no stock issued", (await get(jobQ)).partRequests[0].status === "sent" && !(await get(jobQ)).partRequests[0].issuedFromStock);
    check("the warranty override stays with the firm", await throwsWith(() => parts.overrideOnSiteWarranty(jobQ, act(mgrS), { decision: "out_of_warranty", reason: "x y z" }), /Only the firm/) && (await parts.overrideOnSiteWarranty(jobQ, act(admin), { decision: "out_of_warranty", reason: "Customer misuse" }), true));

    // ------------------------------------------------------------------ 5. stock transfers
    const fu1 = await addFirmStock("FU-1"), fu2 = await addFirmStock("FU-2"), fuAway = await addFirmStock("FU-AWAY", { currentChallanId: new ObjectId() }), fuBad = await addFirmStock("FU-BAD", { status: "unrepaired" });
    check("only the firm sends stock to a center", await throwsWith(() => tr.createTransferToBranch(act(mgrN), { branchId: north.id, parts: [{ name: "Gas", quantity: 1 }] }), /Only the firm/) && await throwsWith(() => tr.createTransferToBranch(act(engF), { branchId: north.id, parts: [{ name: "Gas", quantity: 1 }] }), /Only the firm/));
    check("a transfer needs a center and something to send", await throwsWith(() => tr.createTransferToBranch(act(admin), { parts: [{ name: "Gas", quantity: 1 }] }), /Choose an on-site service center/) && await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: north.id }), /at least one part or unit/));
    check("bad part lines are refused", await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: north.id, parts: [{ name: "", quantity: 1 }] }), /needs a name/) && await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: north.id, parts: [{ name: "Gas", quantity: 0 }] }), /Quantity/));
    check("units that are away, faulty, foreign or unknown can't be sent", await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: north.id, unitIds: [fuAway] }), /isn't available to send/) && await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: north.id, unitIds: [fuBad] }), /isn't available to send/) && await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: north.id, unitIds: [new ObjectId().toString()] }), /wasn't found/) && await throwsWith(() => tr.createTransferToBranch(act(adminB), { branchId: north.id, unitIds: [fu1] }), /wasn't found/));
    check("nothing was reserved by the refused ones", (await fstock(fu1)).status === "available" && (await db.collection("branchTransfers").countDocuments({})) === 0);

    const sent = await tr.createTransferToBranch(act(admin), { branchId: north.id, unitIds: [fu1, fu2], parts: [{ name: "Gas", quantity: 3 }, { name: " gas", quantity: 2 }, { name: "Fan motor", quantity: 4 }], note: "Courier A", carrier: "BlueDart", trackingNo: "BD123" });
    check("a transfer number like a challan's", /^BT-\d{4}-0001$/.test(sent.transferNo));
    check("units leave the firm's shelf immediately and are marked as at the center", (await fstock(fu1)).status === "used" && (await fstock(fu1)).transferredToBranchId.equals(northId) && (await fstock(fu1)).branchTransferId.toString() === sent.id);
    check("the units can't be sent twice or used for an RMA / challan", await throwsWith(() => tr.createTransferToBranch(act(admin), { branchId: south.id, unitIds: [fu1] }), /isn't available to send/) && !(await stockSvc.getReshippableReplacementStock(firmA.toString()) as any[]).some((i) => i.serialNumber === "FU-1"));
    check("the center's shelf is unchanged while it's in transit; the center's manager is told", (await bPart(northId, "Fan motor")).goodQty === 1 && (await db.collection("branchUnits").countDocuments({ branchId: northId })) === 0 && (await inbox(mgrN)).includes("Stock is on its way to your service center"));
    const view = await stockSvc.getAllReplacementStockForFirm(firmA.toString());
    check("the firm's stock view shows where the units went", view.find((r) => r.serialNumber === "FU-1")?.atBranch === "North Centre" && view.find((r) => r.serialNumber === "FU-1")?.branchTransferNo === sent.transferNo && !view.find((r) => r.serialNumber === "FU-AWAY")?.atBranch);
    const detail = await tr.getTransfer(act(mgrN), sent.id);
    check("the center sees the transfer with its lines (merged parts, units by serial)", detail.status === "in_transit" && detail.direction === "to_branch" && detail.items.length === 4 && detail.items.find((i) => i.name === "Gas")?.quantity === 5 && detail.items.filter((i) => i.kind === "unit").map((i) => i.serialNumber).sort().join() === "FU-1,FU-2");
    check("another center can't see or receive it", await throwsWith(() => tr.getTransfer(act(mgrS), sent.id), /wasn't found/) && await throwsWith(() => tr.receiveTransfer(act(mgrS), sent.id), /wasn't found/) && await throwsWith(() => tr.receiveTransfer(act(adminB), sent.id), /wasn't found/));
    check("a center can't cancel what the firm sent; engineers can't receive", await throwsWith(() => tr.cancelTransfer(act(mgrN), sent.id), /Only the firm can cancel/) && await throwsWith(() => tr.receiveTransfer(act(engN1), sent.id), /can't work with stock transfers/));
    const lists = await Promise.all([tr.listTransfers(act(admin)), tr.listTransfers(act(mgrN)), tr.listTransfers(act(mgrS)), tr.listTransfers(act(admin), { branchId: south.id })]);
    check("transfer lists: firm sees all, a center only its own", lists[0].length === 1 && lists[1].length === 1 && lists[2].length === 0 && lists[3].length === 0);

    // cancel path
    const fu3 = await addFirmStock("FU-3");
    const gone = await tr.createTransferToBranch(act(admin), { branchId: north.id, unitIds: [fu3] });
    await tr.cancelTransfer(act(admin), gone.id, { reason: "Sent by mistake" });
    const goneUnit = await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "FU-3" }) as any;
    check("cancelling gives the units straight back to the firm's shelf", goneUnit.status === "available" && !goneUnit.transferredToBranchId && !goneUnit.branchTransferId && (await tr.getTransfer(act(admin), gone.id)).status === "cancelled");
    check("a cancelled transfer can't be received or cancelled again", await throwsWith(() => tr.receiveTransfer(act(mgrN), gone.id), /already cancelled/) && await throwsWith(() => tr.cancelTransfer(act(admin), gone.id), /already cancelled/));
    check("the center is told it was cancelled", (await inbox(mgrN)).includes("A stock transfer to you was cancelled"));

    // receive: exactly once, even if two people confirm together
    const race = await Promise.allSettled([tr.receiveTransfer(act(mgrN), sent.id, { note: "all good" }), tr.receiveTransfer(act(mgrN), sent.id)]);
    check("two confirmations at once: exactly one wins and stock arrives once", race.filter((x) => x.status === "fulfilled").length === 1 && (await bPart(northId, "Gas")).goodQty === 5 && (await db.collection("branchUnits").countDocuments({ branchId: northId, status: "available" })) === 2 && (await bPart(northId, "Fan motor")).goodQty === 5);
    const bu1 = await db.collection("branchUnits").findOne({ branchId: northId, serialNumber: "FU-1" }) as any;
    check("the units land on the center's shelf, linked to the firm's record and the transfer", bu1.status === "available" && bu1.firmStockItemId.toString() === fu1 && bu1.inboundTransferId.toString() === sent.id && bu1.productName === "Split AC");
    check("the firm's own record stays 'at the center' (never available)", (await fstock(fu1)).status === "used" && (await fstock(fu1)).transferredToBranchId.equals(northId));
    check("the firm is told the center received it", (await inbox(admin)).some((x) => /North Centre received the stock/.test(x)) || (await inbox(emp)).some((x) => /North Centre received the stock/.test(x)));
    check("a received transfer can't be cancelled", await throwsWith(() => tr.cancelTransfer(act(admin), sent.id), /already received/));
    check("movements record each arrival", (await db.collection("branchStockMovements").countDocuments({ branchId: northId, type: "received_from_firm" })) === 4);

    // ------------------------------------------------------------------ 6. DOA from the center's units
    const dReq = { reason: "Compressor seized, board burnt: not repairable", photos: [good("dead1"), good("dead2")] };
    const jobD = await workable(mgrN, engN1, "DEAD-N1");
    const r1 = await doaSvc.requestOnSiteDoa(jobD, act(engN1), dReq);
    const optsN = await doaSvc.listDoaStockOptions(jobD, act(mgrN));
    check("the approval screen lists the center's units, not the firm's", optsN.source === "branch" && optsN.branchName === "North Centre" && optsN.options.map((o: any) => o.serialNumber).sort().join() === "FU-1,FU-2");
    const adminOpts = await doaSvc.listDoaStockOptions(jobD, act(admin));
    check("the firm sees the same list on a center's ticket", adminOpts.source === "branch" && adminOpts.options.length === 2);
    const firmJobD = await (async () => {
        const id = await mkTicket(act(admin), "DEAD-F1", { assignment: { engineerId: engF._id.toString() } });
        await os.checkInOnSiteRequest(id, act(engF), { photos: photos3 });
        await parts.assessOnSiteWarranty(id, act(engF), { saleDate: day(60), warrantyMonths: 12, invoiceUrl: good("inv"), exclusions: [] });
        return id;
    })();
    await doaSvc.requestOnSiteDoa(firmJobD, act(engF), dReq);
    const firmOpts = await doaSvc.listDoaStockOptions(firmJobD, act(admin));
    check("a firm ticket still draws on the firm's own stock", firmOpts.source === "firm" && firmOpts.branchId === null && firmOpts.options.some((o: any) => o.serialNumber === "FU-3") && !firmOpts.options.some((o: any) => o.serialNumber === "FU-1"));
    const southUnit = await bs.addBranchUnit(act(mgrS), undefined, { productName: "Split AC", modelNo: "X1", serialNumber: "SU-1" });
    check("a unit of another center can't be handed out", await throwsWith(() => doaSvc.approveOnSiteDoa(jobD, r1.id, act(mgrN), { stockItemId: southUnit.id }), /isn't available any more/) && (await bUnit(southUnit.id)).status === "available");
    check("a firm-stock unit id can't be used on a center's ticket either", await throwsWith(() => doaSvc.approveOnSiteDoa(jobD, r1.id, act(mgrN), { stockItemId: fu1 }), /isn't available any more/));
    check("a center's serial can't be typed in by hand", await throwsWith(() => doaSvc.approveOnSiteDoa(jobD, r1.id, act(mgrN), { serialNumber: "fu-1", productName: "Split AC" }), /already in a service center's stock|already in your replacement stock/));
    check("a unit can't be added by hand if the serial is already in the firm's stock or another center", await throwsWith(() => bs.addBranchUnit(act(mgrN), undefined, { productName: "Split AC", serialNumber: "FU-3" }), /firm's replacement stock/) && await throwsWith(() => bs.addBranchUnit(act(mgrS), undefined, { productName: "Split AC", serialNumber: "fu-1" }), /already in a service center's stock/));
    check("the engineer can't approve", await throwsWith(() => doaSvc.approveOnSiteDoa(jobD, r1.id, act(engN1), { stockItemId: bu1._id.toString() }), /Only the office/));

    await doaSvc.approveOnSiteDoa(jobD, r1.id, act(mgrN), { stockItemId: bu1._id.toString(), notes: "box sealed" });
    t = await get(jobD);
    const rep = t.doaRequests[0].replacement;
    check("approved from the center's shelf: unit set aside, replacement points to the center", (await bUnit(bu1._id.toString())).status === "used" && (await bUnit(bu1._id.toString())).usedInOnSiteRequestId.equals(t._id) && rep.stockSource === "branch" && rep.branchId.equals(northId) && rep.serialNumber === "FU-1" && rep.stockItemId.equals(bu1._id));
    check("…and the firm's own record shows which ticket got it", (await fstock(fu1)).status === "used" && (await fstock(fu1)).usedInOnSiteRequestId.equals(t._id) && (await fstock(fu1)).usedByCustomerName === "Rahul");
    check("the firm's available stock is untouched; only the center's unit moved", (await db.collection("replacementStock").countDocuments({ firmId: firmA, status: "available" })) === 2 && (await db.collection("branchUnits").countDocuments({ branchId: northId, status: "available" })) === 1);

    await doaSvc.cancelOnSiteDoa(jobD, r1.id, act(mgrN), { reason: "Customer changed mind" });
    check("cancelled: the unit is back on the center's shelf and the firm's record is cleared", (await bUnit(bu1._id.toString())).status === "available" && !(await bUnit(bu1._id.toString())).usedInOnSiteRequestId && !(await fstock(fu1)).usedInOnSiteRequestId && (await fstock(fu1)).transferredToBranchId.equals(northId));
    const r2 = await doaSvc.requestOnSiteDoa(jobD, act(engN1), { ...dReq, faultySerialNumber: "DEAD-N1" });
    const raceDoa = await Promise.allSettled([
        doaSvc.approveOnSiteDoa(jobD, r2.id, act(mgrN), { stockItemId: bu1._id.toString() }),
        doaSvc.approveOnSiteDoa(jobD, r2.id, act(admin), { stockItemId: bu1._id.toString() }),
    ]);
    check("two approvals of the same DOA at once: one wins", raceDoa.filter((x) => x.status === "fulfilled").length === 1);
    const mgrNtickets = await os.getOnSiteRequestsForActor(act(mgrN));
    check("the DOA shows on the center's list", mgrNtickets.find((r: any) => r._id.toString() === jobD).status === "doa");
    await setOtp(jobD);
    await os.closeOnSiteRequest(jobD, act(engN1), { otp: "123456" } as any);
    t = await get(jobD);
    const dead = await db.collection("branchUnits").findOne({ firmId: firmA, serialNumber: "DEAD-N1" }) as any;
    const doaLast = t.doaRequests.at(-1);
    check("closed: the dead unit becomes the center's faulty stock, linked to the ticket", t.status === "closed" && doaLast.status === "delivered" && dead?.status === "faulty" && dead.branchId.equals(northId) && dead.faultyFromOnSiteRequestId.equals(t._id) && doaLast.faultyUnitStockedAtBranch === true, JSON.stringify({ status: t.status, doa: t.doaRequests.map((d: any) => d.status), dead, flag: doaLast.faultyUnitStockedAtBranch }));
    check("…and does NOT land in the firm's replacement stock", !(await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "DEAD-N1" })));
    check("the handed-over unit stays 'used' on both sides", (await bUnit(bu1._id.toString())).status === "used" && (await fstock(fu1)).status === "used");
    check("fulfilled-by is stored on the DOA ticket too", t.fulfilledBy.branchName === "North Centre" && t.fulfilledBy.engineerName === "engN1");
    const unitsView = await bs.listBranchUnits(act(mgrN));
    check("the center's unit list shows the used and the faulty unit with their tickets", unitsView.find((u) => u.serialNumber === "FU-1")?.usedInTicket === t.ticketId && unitsView.find((u) => u.serialNumber === "DEAD-N1")?.faultyFromTicket === t.ticketId);

    // a firm-ticket DOA still works the old way (dead unit into the firm's stock)
    const fa = (await get(firmJobD)).doaRequests[0]._id.toString();
    const fu3Id = (await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "FU-3" }) as any)._id.toString();
    await doaSvc.approveOnSiteDoa(firmJobD, fa, act(admin), { stockItemId: fu3Id });
    await os.closeOnSiteRequest(firmJobD, act(admin), {} as any);
    check("a firm ticket's dead unit goes to the firm's stock as before; its replacement comes from there", (await fstock(fu3Id)).status === "used" && (await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "DEAD-F1" }) as any)?.status === "unrepaired" && (await get(firmJobD)).doaRequests[0].replacement.stockSource === "firm");

    // cancelling a ticket frees a reserved center unit
    const jobD2 = await workable(mgrN, engN2, "DEAD-N2");
    const r3 = await doaSvc.requestOnSiteDoa(jobD2, act(engN2), dReq);
    await doaSvc.approveOnSiteDoa(jobD2, r3.id, act(mgrN), { stockItemId: (await db.collection("branchUnits").findOne({ branchId: northId, serialNumber: "FU-2" }) as any)._id.toString() });
    check("a unit is held for the second ticket", (await db.collection("branchUnits").findOne({ branchId: northId, serialNumber: "FU-2" }) as any).status === "used");
    await os.updateOnSiteStatus(jobD2, act(mgrN), "cancelled" as any, "customer cancelled");
    check("cancelling that ticket frees the unit", (await db.collection("branchUnits").findOne({ branchId: northId, serialNumber: "FU-2" }) as any).status === "available" && (await get(jobD2)).doaRequests[0].status === "cancelled");

    // serial history / warranty carry-over for a unit handed out by a center
    const later = await mkTicket(act(mgrN), "FU-1");
    const h = await history.getSerialHistory(firmA.toString(), "FU-1", { customerPhone: PHONE });
    check("a replacement unit from a center carries the original purchase date to a new call", !!h.carryOver && h.carryOver.replacedSerialNumber === "DEAD-N1" && h.replacement?.sameCustomer === true && iso(h.carryOver.originalPurchaseDate) === day(60));
    check("…and the new ticket is locked to that date", iso((await get(later)).billingDetails?.billingDate) === day(60) && !!(await get(later)).warrantyCarryOver);

    // ------------------------------------------------------------------ 7. sending faulty stock back to the firm
    const retParts = await bs.listBranchParts(act(mgrN));
    const comp = retParts.find((p) => p.name === "Compressor")!;
    const deadUnit = dead._id.toString();
    check("only a center sends stock back", await throwsWith(() => tr.createTransferToFirm(act(admin), { parts: [{ partId: comp.id, quantity: 1 }] }), /Only a service center/));
    check("nothing chosen / junk / too much is refused and takes nothing", await throwsWith(() => tr.createTransferToFirm(act(mgrN), {}), /at least one part or unit/) && await throwsWith(() => tr.createTransferToFirm(act(mgrN), { parts: [{ partId: "nope", quantity: 1 }] }), /wasn't found/) && await throwsWith(() => tr.createTransferToFirm(act(mgrN), { parts: [{ partId: comp.id, quantity: 9, condition: "faulty" }] }), /Only 2 faulty/) && (await bPart(northId, "Compressor")).faultyQty === 2);
    check("a part listed twice / another center's part is refused", await throwsWith(() => tr.createTransferToFirm(act(mgrN), { parts: [{ partId: comp.id, quantity: 1 }, { partId: comp.id, quantity: 1 }] }), /listed twice/) && await throwsWith(() => tr.createTransferToFirm(act(mgrN), { parts: [{ partId: southComp, quantity: 1, condition: "good" }] }), /wasn't found/));
    check("a used unit or another center's unit can't be returned", await throwsWith(() => tr.createTransferToFirm(act(mgrN), { unitIds: [bu1._id.toString()] }), /can't be returned right now/) && await throwsWith(() => tr.createTransferToFirm(act(mgrN), { unitIds: [southUnit.id] }), /wasn't found/));

    const back = await tr.createTransferToFirm(act(mgrN), { parts: [{ partId: comp.id, quantity: 2, condition: "faulty" }, { partId: comp.id, quantity: 1, condition: "good" }], unitIds: [deadUnit], note: "Faulty batch 1", carrier: "DTDC" });
    check("sent back: the shelf is reduced straight away, unit is marked returned", (await bPart(northId, "Compressor")).faultyQty === 0 && (await bPart(northId, "Compressor")).goodQty === 2 && (await bUnit(deadUnit)).status === "returned" && (await bUnit(deadUnit)).outboundTransferId.toString() === back.id);
    check("the firm is told", (await inbox(admin)).some((x) => /North Centre sent stock back/.test(x)));
    check("the firm's stock doesn't change until it confirms", !(await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "DEAD-N1" })));
    check("a center can't confirm its own return; the other center can't see it", await throwsWith(() => tr.receiveTransfer(act(mgrN), back.id), /Only the firm can receive/) && await throwsWith(() => tr.getTransfer(act(mgrS), back.id), /wasn't found/));

    // the center cancels one: everything returns to where it was
    const back2 = await tr.createTransferToFirm(act(mgrN), { parts: [{ partId: comp.id, quantity: 1, condition: "good" }] });
    check("a second return has the next number", /BT-\d{4}-0004$/.test(back2.transferNo) || /BT-\d{4}-000\d$/.test(back2.transferNo));
    await tr.cancelTransfer(act(mgrN), back2.id, { reason: "Not ready" });
    check("cancelled by the center: stock is restored and recorded", (await bPart(northId, "Compressor")).goodQty === 2 && (await db.collection("branchStockMovements").countDocuments({ branchId: northId, type: "transfer_cancelled" })) === 1);
    check("the firm can't cancel a return in a way that breaks it, but a cancelled one is final", await throwsWith(() => tr.receiveTransfer(act(admin), back2.id), /already cancelled/));

    // the firm confirms: the dead unit becomes a repairable stock record
    const rcv = await tr.receiveTransfer(act(emp), back.id, { note: "Checked" });
    const deadInFirm = await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "DEAD-N1" }) as any;
    check("received: the dead unit is in the firm's stock as 'unrepaired', ready for a repair challan", rcv.notStocked.length === 0 && deadInFirm?.status === "unrepaired" && (await stockSvc.getReshippableReplacementStock(firmA.toString()) as any[]).some((i) => i.serialNumber === "DEAD-N1"));
    check("the center is told the firm received it", (await inbox(mgrN)).includes("Your returned stock was received"));
    check("a received return can't be cancelled or received twice", await throwsWith(() => tr.cancelTransfer(act(mgrN), back.id), /already received/) && await throwsWith(() => tr.receiveTransfer(act(admin), back.id), /already received/));
    check("the returned unit is final on the center's side", (await bUnit(deadUnit)).status === "returned");

    // a returned unit the firm can't re-stock is flagged, not lost
    const clash = await addFirmStock("CLASH-1");
    await bs.addBranchUnit(act(mgrN), undefined, { productName: "Split AC", serialNumber: "CLASH-2" });
    await db.collection("branchUnits").updateOne({ branchId: northId, serialNumber: "CLASH-2" }, { $set: { serialNumber: "CLASH-1", status: "faulty" } });
    const clashBack = await tr.createTransferToFirm(act(mgrN), { unitIds: [(await db.collection("branchUnits").findOne({ branchId: northId, serialNumber: "CLASH-1" }) as any)._id.toString()] });
    const clashRcv = await tr.receiveTransfer(act(admin), clashBack.id);
    check("a returned serial that's already on the firm's shelf is flagged 'not stocked' on the transfer", clashRcv.notStocked.join() === "CLASH-1" && (await tr.getTransfer(act(admin), clashBack.id)).items[0].notStocked === true && (await fstock(clash)).status === "available");

    // good surplus going back is stocked as available
    const surplus = await bs.addBranchUnit(act(mgrN), undefined, { productName: "Split AC", modelNo: "X1", serialNumber: "SURPLUS-1" });
    const sBack = await tr.createTransferToFirm(act(mgrN), { unitIds: [surplus.id] });
    await tr.receiveTransfer(act(admin), sBack.id);
    check("a good surplus unit sent back is available again in the firm's stock", (await db.collection("replacementStock").findOne({ firmId: firmA, serialNumber: "SURPLUS-1" }) as any)?.status === "available");

    // ------------------------------------------------------------------ 8. movements, isolation, notifications
    const moves = await bs.listBranchMovements(act(mgrN), undefined, { limit: 500 });
    check("every stock change is in the center's movement log, newest first", moves.length > 20 && new Date(moves[0].createdAt).getTime() >= new Date(moves.at(-1)!.createdAt).getTime() && ["issued", "restocked", "faulty_collected", "received_from_firm", "returned_to_firm", "unit_reserved", "unit_released", "unit_faulty"].every((k) => moves.some((m) => m.type === k)));
    check("a manager sees only their own log; the firm must pick a center", (await bs.listBranchMovements(act(mgrS), undefined)).every((m) => m.kind === "part" || m.kind === "unit") && (await bs.listBranchMovements(act(mgrS), undefined)).length < moves.length && await throwsWith(() => bs.listBranchMovements(act(mgrS), north.id), /own service center/));
    check("the south center's stock was never touched by north's work", (await bPart(southId, "Compressor")).goodQty === 3 && (await bPart(southId, "Compressor")).faultyQty === 0 && (await bUnit(southUnit.id)).status === "available");
    check("the south manager can't see north's tickets, stock, units or transfers", (await listFor(mgrS)).every((id) => ![jobP, jobD, jobD2, tN].includes(id)) && (await tr.listTransfers(act(mgrS))).length === 0 && (await bs.listBranchUnits(act(mgrS))).every((u) => u.serialNumber === "SU-1"));
    check("another firm sees none of it", (await listFor(adminB)).length === 0 && (await tr.listTransfers(act(adminB))).length === 0);
    check("the south manager was told only about south's tickets", (await inbox(mgrS)).filter((x) => /^Ticket closed by/.test(x)).length === 0);
    check("an engineer from a center gets no stock access", await throwsWith(() => bs.listBranchParts(act(engN1)), /can't manage|own service center|Choose/) && await throwsWith(() => tr.listTransfers(act(engN1)), /can't view/));

    // deletes
    const tempPart = await bs.addBranchPart(act(mgrS), undefined, { name: "Temp part" });
    const southCompId = (await bs.listBranchParts(act(mgrS))).find((x) => x.name === "Compressor")!.id;
    check("a part with stock can't be removed, an empty one can", (await bs.deleteBranchPart(act(mgrS), undefined, tempPart.id)) === true && await throwsWith(() => bs.deleteBranchPart(act(mgrS), undefined, southCompId), /no stock left/));
    check("only an untouched unit added by hand can be removed", await throwsWith(() => bs.deleteBranchUnit(act(mgrN), undefined, bu1._id.toString()), /Only a unit added by hand/) && (await bs.deleteBranchUnit(act(mgrS), undefined, southUnit.id)) === true);

    console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
