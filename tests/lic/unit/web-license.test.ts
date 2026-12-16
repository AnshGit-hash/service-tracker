import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canComplete, canEnterStep, contactLine, firstOpenStep, hasContact, LICENSE_REASONS, limitPercent, limitText, moduleLists, NO_CONTACT_TEXT,
  passwordProblem, problemCopy, reasonCopy, readProvider, recoveryCopy, stillToDo, updatesEnded, updatesNote, wizardUpdatesNote, REASON_CODE,
  type SetupSteps,
} from "@/components/license/messages";
import { ownerSetupBody, signInPath } from "@/components/license/api";

const ROOT = resolve(__dirname, "../../..");

describe("reason-code messages (T-191)", () => {
  it("has a plain-language message and a code for every LICENSE_INVALID reason", () => {
    expect(LICENSE_REASONS).toHaveLength(7);
    for (const r of LICENSE_REASONS) {
      const c = reasonCopy(r);
      expect(c.title.length).toBeGreaterThan(10);
      expect(c.body.length).toBeGreaterThan(20);
      expect(c.code).toBe(REASON_CODE[r]);
      expect(c.code).toMatch(/^LIC-[A-Z]+$/);
      // plain words: no raw enum names leak into the copy
      expect(`${c.title} ${c.body}`).not.toMatch(/BAD_SIGNATURE|UNKNOWN_KEY|WRONG_EDITION|OLDER_THAN_INSTALLED|WRONG_FIRM|WRONG_DOMAIN|(?<!LIC-)MALFORMED/);
    }
  });
  it("uses the DESIGN wording for a changed key and a wrong domain", () => {
    expect(reasonCopy("BAD_SIGNATURE").title).toBe("This key is not valid.");
    expect(reasonCopy("BAD_SIGNATURE").body).toContain("quote LIC-SIGNATURE");
    const d = reasonCopy("WRONG_DOMAIN", { appPublicHost: "localhost:3000", licensedDomains: ["service.acme.in"] });
    expect(d.body).toContain("service.acme.in");
    expect(d.body).toContain("localhost:3000");
    expect(d.body).toContain("LIC-DOMAIN");
  });
  it("maps firm mismatch and older key to LIC-MISMATCH and says features did not change", () => {
    expect(reasonCopy("WRONG_FIRM").code).toBe("LIC-MISMATCH");
    expect(reasonCopy("OLDER_THAN_INSTALLED").body).toContain("did not change");
  });
  it("falls back safely on unknown or missing reasons", () => {
    expect(reasonCopy(undefined).title).toBe("This key is not valid.");
    expect(reasonCopy("SOMETHING_NEW").code).toBe("LIC-SIGNATURE");
    expect(problemCopy(undefined).code).toBe("");
    expect(problemCopy("WRONG_DOMAIN").summary).toContain("web address");
  });
  it("names recovery failures in plain words", () => {
    for (const r of ["BAD_SIGNATURE", "WRONG_LICENSE", "WRONG_DOMAIN", "EXPIRED", "USED"]) expect(recoveryCopy(r).length).toBeGreaterThan(20);
    expect(recoveryCopy("EXPIRED")).toContain("48 hours");
    expect(recoveryCopy("nope")).toContain("did not work");
  });
});

describe("updates-until note (US-018)", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  it("is absent while updates are included", () => {
    expect(updatesNote("2027-12-10", undefined, now)).toBeNull();
    expect(updatesNote("2026-12-11", undefined, now)).toBeNull(); // last day still included
    expect(updatesNote("2020-01-01", true, now)).toBeNull(); // server flag wins
  });
  it("says the software keeps working once passed", () => {
    const n = updatesNote("2026-12-10", undefined, now)!;
    expect(n).toContain("Updates and support ended on 10 Dec 2026");
    expect(n).toContain("keeps working");
    expect(updatesNote("2030-01-01", false, now)).toContain("keeps working");
  });
  it("counts the IST calendar day", () => {
    expect(updatesEnded("2026-12-11", undefined, new Date("2026-12-11T19:00:00Z"))).toBe(true); // 12 Dec in India
  });
  it("wizard note matches the design text", () => {
    expect(wizardUpdatesNote("2026-12-10")).toContain("Your free updates ended on 10 Dec 2026. The software still works fully");
  });
});

describe("wizard step gating (US-013)", () => {
  const none: SetupSteps = { license: "todo", domain: "todo", owner: "todo", firm: "todo", integrations: "todo", health: "todo" };
  it("starts at the license step and blocks later steps", () => {
    expect(firstOpenStep(none)).toBe("license");
    expect(canEnterStep("license", none)).toBe(true);
    expect(canEnterStep("owner", none)).toBe(false);
    expect(canEnterStep("complete", none)).toBe(false);
  });
  it("unlocks steps in order and resumes at the first open one", () => {
    const s: SetupSteps = { ...none, license: "done", domain: "done" };
    expect(firstOpenStep(s)).toBe("owner");
    expect(canEnterStep("owner", s)).toBe(true);
    expect(canEnterStep("firm", s)).toBe(false);
    expect(canEnterStep("license", s)).toBe(true); // going back is allowed
  });
  it("only reaches the end when everything before is done", () => {
    const all = Object.fromEntries(Object.keys(none).map((k) => [k, "done"])) as SetupSteps;
    expect(firstOpenStep(all)).toBe("complete");
    expect(canEnterStep("complete", all)).toBe(true);
    expect(firstOpenStep(undefined)).toBe("license");
  });
  it("complete needs license, owner and firm (API 409 rule)", () => {
    expect(canComplete({ ...none, license: "done", owner: "done" })).toBe(false);
    expect(canComplete({ ...none, license: "done", owner: "done", firm: "done" })).toBe(true);
    expect(canComplete(undefined)).toBe(false);
  });
  it("enforces the owner password rules", () => {
    expect(passwordProblem("short1", "short1")).toContain("at least 12");
    expect(passwordProblem("onlyletterslong", "onlyletterslong")).toContain("letters and numbers");
    expect(passwordProblem("goodpassword12", "different12345")).toBe("The two passwords are not the same.");
    expect(passwordProblem("goodpassword12", "goodpassword12")).toBeNull();
  });
  it("skipped integrations show up as Setup needed on the Done step", () => {
    const list = stillToDo({ whatsapp: true, email: false });
    expect(list[0]).toContain("Setup needed");
    expect(list.join(" ")).not.toContain("email");
    expect(stillToDo({ whatsapp: false, email: false })).toEqual(["Add your staff", "Save your recovery note"]);
  });
  it("sends the finished wizard to the sign-in page, which is the home page", () => {
    expect(signInPath("/login")).toBe("/");
    expect(signInPath(undefined)).toBe("/");
  });
});

describe("provider contact: never invented", () => {
  it("shows nothing when the license has no provider", () => {
    for (const src of [null, undefined, {}, { provider: null }, { provider: "x" }, { provider: {} }]) {
      const p = readProvider(src);
      expect(hasContact(p)).toBe(false);
      expect(contactLine(p)).toBe("");
    }
    expect(NO_CONTACT_TEXT).not.toMatch(/@|\d{5}/);
  });
  it("passes through only what the payload carries", () => {
    const p = readProvider({ provider: { name: "Acme Support", email: "help@acme.example", phone: null, extra: "ignored" } });
    expect(p).toEqual({ name: "Acme Support", email: "help@acme.example", phone: null });
    expect(contactLine(p)).toBe("Acme Support: help@acme.example");
  });
  it("source files hold no hard-coded emails, phone numbers or URLs", () => {
    const dir = resolve(ROOT, "components/license");
    const files = [...readdirSync(dir).map((f) => resolve(dir, f)), ...["setup", "license", "license-problem", "recover"].map((d) => resolve(ROOT, `app/${d}/page.tsx`))];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
      expect(text, f).not.toMatch(/\+\d{2}[\s\d]{8,}/);
      expect(text, f).not.toMatch(/https?:\/\/(?!localhost)/);
    }
  });
  it("source files show no prices or plan names", () => {
    const dir = resolve(ROOT, "components/license");
    for (const f of readdirSync(dir)) {
      const text = readFileSync(resolve(dir, f), "utf8");
      expect(text, f).not.toMatch(/[₹$]\s?\d|\bRs\.?\s?\d|\b(basic|premium|pro|enterprise|starter)\s+plan\b|\/month|per month/i);
    }
  });
});

describe("license page helpers", () => {
  it("lists modules by name and ignores unknown keys", () => {
    const { on, off } = moduleLists({ "service-requests": true, "transport-challans": false, "made-up-module": true });
    expect(on).toHaveLength(1);
    expect(on[0]).toContain("Service Requests");
    expect(off).toHaveLength(1);
    expect(on.concat(off).join(" ")).not.toContain("made-up");
  });
  it("describes limits with usage, unlimited and clamped percent", () => {
    expect(limitText({ resource: "employees", limit: 25, used: 9, percent: 36 })).toBe("9 of 25 used");
    expect(limitText({ resource: "products", limit: null, used: 4, percent: null })).toBe("4 used, no limit");
    expect(limitPercent({ resource: "products", limit: null, used: 4, percent: null })).toBeNull();
    expect(limitPercent({ resource: "employees", limit: 10, used: 30, percent: 300 })).toBe(100);
    expect(limitPercent({ resource: "employees", limit: 0, used: 0, percent: null as unknown as number })).toBe(100);
  });
});

describe("setup wizard owner step: hand-over password change", () => {
  const f = { name: " Asha ", email: " asha@firm.test ", phone: " 9876543210 ", password: "A-long-password-123" };
  it("sends mustChangePassword: true only when the box is ticked", () => {
    expect(ownerSetupBody(f, false)).toEqual({ name: "Asha", email: "asha@firm.test", phone: "9876543210", password: f.password });
    expect("mustChangePassword" in ownerSetupBody(f, false)).toBe(false);
    expect(ownerSetupBody(f, true)).toMatchObject({ mustChangePassword: true });
  });
  it("has a labelled, default-off checkbox wired to the helper", () => {
    const src = readFileSync(resolve(ROOT, "components/license/wizard.tsx"), "utf8");
    expect(src).toMatch(/useState\(false\);\s*\n\s*const set = /);
    expect(src).toContain("const [mustChange, setMustChange] = useState(false)");
    expect(src).toMatch(/<label htmlFor="o-must"[^>]*>[\s\S]*?<input id="o-must" type="checkbox" checked=\{mustChange\}/);
    expect(src).toContain("Ask the owner to choose a new password at first sign-in");
    expect(src).toContain("ownerSetupBody(");
  });
});
