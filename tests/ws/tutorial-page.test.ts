import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTutorialAsset, readTutorialPage } from "@/lib/tutorial";
import { GET as getPage } from "@/app/tutorial/route";
import { GET as getFile } from "@/app/tutorial/[...file]/route";

// The public tutorial at /tutorial (lib/tutorial.ts): its files are read from the folder TUTORIAL_DIR names.
// These tests use a small stand-in folder, and a file beside it that must never be served.

const PAGE = `<!DOCTYPE html><html><head><title>Walkthrough</title>
<meta name="claude:search" content="a note for another host">
</head><body><script src="tours.js"></script><script>start()</script></body></html>`;

const BUILD = "0a1b2c3d4e5f";
const DATA = "window.TOUR = {};";
const SHEET = Buffer.from("RIFFxxxxWEBP");
// Each write gets its own time of change. The code under test notices a replaced file by its size and time of change, and two
// writes in one test can otherwise land in the same millisecond with the same size.
let clock = Math.floor(Date.now() / 1000);
function put(file: string, body: string | Buffer): void {
    writeFileSync(file, body);
    clock += 2;
    utimesSync(file, clock, clock);
}
const sha1 = (body: string | Buffer) => createHash("sha1").update(body).digest("hex");
/** The build's own list, as the tutorial build writes it: its id and the sha1 of each file. */
const buildList = (files: Record<string, string>, id: string = BUILD) => JSON.stringify({ id, files });
const LISTED = { "index.html": sha1(PAGE), "tours.js": sha1(DATA), "a/001.webp": sha1(SHEET), "a/002.webp": sha1("the new sheet") };

let root: string;
let dir: string;
const envBefore = { dir: process.env.TUTORIAL_DIR, edition: process.env.SMARTCARE_EDITION };

beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "tutorial-test-"));
    dir = path.join(root, "files");
    mkdirSync(path.join(dir, "a"), { recursive: true });
    put(path.join(dir, "index.html"), PAGE);
    put(path.join(dir, "tours.js"), DATA);
    put(path.join(dir, "a", "001.webp"), SHEET);
    // a sheet from an older build that the copy of the new build has not replaced yet: same size as the new one, other content
    put(path.join(dir, "a", "002.webp"), "the old sheet");
    put(path.join(dir, "build.json"), buildList(LISTED));
    put(path.join(dir, "a", "notes.txt"), "not a tutorial file");
    put(path.join(root, "secret.txt"), "outside the tutorial folder");
    process.env.TUTORIAL_DIR = dir;
});

afterEach(() => {
    process.env.TUTORIAL_DIR = dir;
    put(path.join(dir, "index.html"), PAGE);
    put(path.join(dir, "tours.js"), DATA);
    put(path.join(dir, "build.json"), buildList(LISTED));
    if (envBefore.edition === undefined) delete process.env.SMARTCARE_EDITION;
    else process.env.SMARTCARE_EDITION = envBefore.edition;
});

afterAll(() => {
    if (envBefore.dir === undefined) delete process.env.TUTORIAL_DIR;
    else process.env.TUTORIAL_DIR = envBefore.dir;
    rmSync(root, { recursive: true, force: true });
});

const fileRequest = (name: string, init?: RequestInit) =>
    getFile(new Request(`http://localhost/tutorial/${name}`, init), { params: Promise.resolve({ file: name.split("?")[0].split("/") }) });

describe("tutorial files", () => {
    it("serves the data file and the screenshot sheets with their types", async () => {
        const data = await readTutorialAsset("tours.js");
        expect(data?.contentType).toBe("text/javascript; charset=utf-8");
        expect(data?.body.toString()).toBe(DATA);
        const sheet = await readTutorialAsset("a/001.webp");
        expect(sheet?.contentType).toBe("image/webp");
        expect(sheet?.etag).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
        expect(sheet?.build).toBe(BUILD);
    });

    it("refuses every other name, including ways out of the folder", async () => {
        const refused = [
            "index.html", "build.json", "a/notes.txt", "a/003.webp", "a/1.webp", "a/0001.webp", "A/001.WEBP", "a/001.webp/x", "tours.js/x",
            "../secret.txt", "a/../../secret.txt", "..\\secret.txt", "a\\001.webp", "/etc/passwd", path.join(root, "secret.txt"),
            "a/001.webp\0.js", "tours.js\n", "", "a/", "a",
        ];
        for (const name of refused) expect(await readTutorialAsset(name), name).toBeNull();
    });

    it("answers 404 for a refused name and 200 for a real one", async () => {
        const missing = await fileRequest("../secret.txt");
        expect(missing.status).toBe(404);
        expect(await missing.text()).toBe("Not found");
        const sheet = await fileRequest("a/001.webp");
        expect(sheet.status).toBe(200);
        expect(sheet.headers.get("content-type")).toBe("image/webp");
        expect(sheet.headers.get("x-content-type-options")).toBe("nosniff");
        expect(Buffer.from(await sheet.arrayBuffer()).toString()).toBe("RIFFxxxxWEBP");
    });

    it("lets a file be kept for long only under the address of the build it belongs to", async () => {
        const keep = "public, max-age=2592000, immutable";
        expect((await fileRequest(`a/001.webp?v=${BUILD}`)).headers.get("cache-control")).toBe(keep);
        expect((await fileRequest(`tours.js?v=${BUILD}`)).headers.get("cache-control")).toBe(keep);
        // no version, another build's version, an empty one: checked with the server every time
        for (const name of ["a/001.webp", "a/001.webp?v=abc", "a/001.webp?v=", "a/001.webp?v=undefined", `a/001.webp?v=x&v=${BUILD}`]) {
            expect((await fileRequest(name)).headers.get("cache-control"), name).toBe("no-cache");
        }
    });

    it("does not let a file the new build has not replaced yet be kept under the new build's address", async () => {
        // the old file has exactly the size of the new one: only its content tells them apart
        expect("the old sheet".length).toBe("the new sheet".length);
        const stale = await fileRequest(`a/002.webp?v=${BUILD}`);
        expect(stale.status).toBe(200);
        expect(stale.headers.get("cache-control")).toBe("no-cache");
        expect((await readTutorialAsset("a/002.webp"))?.build).toBeUndefined();
        // once the new file has arrived it may be kept
        put(path.join(dir, "a", "002.webp"), "the new sheet");
        expect((await fileRequest(`a/002.webp?v=${BUILD}`)).headers.get("cache-control")).toBe("public, max-age=2592000, immutable");
        put(path.join(dir, "a", "002.webp"), "the old sheet");
    });

    it("does not keep a file for long when the build's list is unusable", async () => {
        for (const list of ['{"id":"' + BUILD + '","files":["a/001.webp"]}', '{"id":"' + BUILD + '","files":{"a/001.webp":12}}', '{"id":"' + BUILD + '"', ""]) {
            put(path.join(dir, "build.json"), list);
            expect((await fileRequest(`a/001.webp?v=${BUILD}`)).headers.get("cache-control"), list).toBe("no-cache");
        }
        // a name that every object has is not a listed file
        put(path.join(dir, "build.json"), buildList({}));
        expect((await readTutorialAsset("tours.js"))?.build).toBeUndefined();
    });

    it("answers 304 when the browser already has this version", async () => {
        const first = await fileRequest("tours.js");
        const etag = first.headers.get("etag")!;
        const again = await fileRequest(`tours.js?v=${BUILD}`, { headers: { "if-none-match": etag } });
        expect(again.status).toBe(304);
        expect(await again.text()).toBe("");
        // the 304 carries what a cache needs to go on keeping the file
        expect(again.headers.get("etag")).toBe(etag);
        expect(again.headers.get("cache-control")).toBe("public, max-age=2592000, immutable");
        expect(again.headers.get("x-content-type-options")).toBe("nosniff");
        const other = await fileRequest("tours.js", { headers: { "if-none-match": '"something-else"' } });
        expect(other.status).toBe(200);
        // a cache in front of the app marks the tag as weak when it compresses, or lists several
        for (const sent of [`W/${etag}`, `"x", W/${etag}`, etag.replace(/"$/, '-gzip"'), "*"]) {
            expect((await fileRequest("tours.js", { headers: { "if-none-match": sent } })).status, sent).toBe(304);
        }
    });
});

describe("tutorial page", () => {
    it("is told where its files are, which version they are, and how to get back to the site", async () => {
        const page = await readTutorialPage();
        const html = page!.body.toString();
        expect(page!.contentType).toBe("text/html; charset=utf-8");
        expect(html).toContain('"TOUR_BASE":"/tutorial/"');
        expect(html).toContain('"TOUR_HOME":{"href":"/home","label":"SmartCare home"}');
        expect(html).toContain(`"TOUR_VER":"${BUILD}"`);
        expect(html).toContain(`<script src="/tutorial/tours.js?v=${BUILD}"></script>`);
        expect(html).not.toContain('<script src="tours.js">');
        expect(html).not.toContain("claude:search");
        expect(html).toContain('<meta name="description"');
        expect(html).toContain('<link rel="icon" href="/icon.png" type="image/png">');
        // the rest of the page is untouched
        expect(html).toContain("<script>start()</script>");
    });

    it("is served at /tutorial and always checked with the server", async () => {
        const res = await getPage(new Request("http://localhost/tutorial"));
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
        expect(res.headers.get("cache-control")).toBe("no-cache");
        expect(await res.text()).toContain("/tutorial/tours.js?v=");
        const again = await getPage(new Request("http://localhost/tutorial", { headers: { "if-none-match": `W/${res.headers.get("etag")}` } }));
        expect(again.status).toBe(304);
    });

    it("has a tag made from the page as sent, so it changes with what the site adds and not only with the files", async () => {
        const page = (await readTutorialPage())!;
        expect(page.etag).toBe(`"${createHash("sha1").update(page.body).digest("base64url").slice(0, 20)}"`);
        put(path.join(dir, "build.json"), buildList(LISTED, "ffffffffffff"));
        const other = (await readTutorialPage())!;
        expect(other.body.toString()).toContain('"TOUR_VER":"ffffffffffff"');
        expect(other.etag).not.toBe(page.etag);
    });

    it("is not served half way through an upload: the page and its data must be the ones the build lists", async () => {
        // the new list has arrived, the data file is still the old one (same length, other content)
        put(path.join(dir, "tours.js"), DATA.replace("{}", "[]"));
        expect(await readTutorialPage()).toBeNull();
        expect((await getPage(new Request("http://localhost/tutorial"))).status).toBe(404);
        put(path.join(dir, "tours.js"), DATA);
        expect(await readTutorialPage()).not.toBeNull();
        // the page file is an older player
        put(path.join(dir, "index.html"), PAGE.replace("Walkthrough", "Walkthrougs"));
        expect(await readTutorialPage()).toBeNull();
    });

    it("refuses a build list whose id could not go safely into the page", async () => {
        const other = path.join(root, "odd");
        mkdirSync(other, { recursive: true });
        put(path.join(other, "index.html"), PAGE);
        put(path.join(other, "tours.js"), DATA);
        process.env.TUTORIAL_DIR = other;
        put(path.join(other, "build.json"), buildList(LISTED));
        expect(await readTutorialPage()).not.toBeNull();
        for (const id of ['"></script><script>alert(1)</script>', "ab", "A1B2C3D4", "a".repeat(41), 12345678]) {
            put(path.join(other, "build.json"), JSON.stringify({ id, files: LISTED }));
            process.env.TUTORIAL_DIR = other;
            expect(await readTutorialPage(), String(id)).toBeNull();
        }
    });

    it("answers 404 with a plain page when the files are not on the server", async () => {
        process.env.TUTORIAL_DIR = path.join(root, "nowhere");
        expect(await readTutorialPage()).toBeNull();
        const res = await getPage(new Request("http://localhost/tutorial"));
        expect(res.status).toBe(404);
        expect(await res.text()).toContain("The tutorial is not available right now");
        expect((await fileRequest("tours.js")).status).toBe(404);
    });

    it("answers 404 when the folder holds something that is not a tutorial build", async () => {
        const other = path.join(root, "other");
        mkdirSync(other, { recursive: true });
        process.env.TUTORIAL_DIR = other;
        // a listed page that is not the player (it does not load the data file), and one that loads it twice
        for (const html of ["<html><body>some other page</body></html>", PAGE.replace("<script>start()", '<script src="tours.js"></script><script>start()')]) {
            put(path.join(other, "index.html"), html);
            put(path.join(other, "tours.js"), DATA);
            put(path.join(other, "build.json"), buildList({ "index.html": sha1(html), "tours.js": sha1(DATA) }));
            expect(await readTutorialPage(), html.slice(0, 30)).toBeNull();
        }
        // the right page without the build's own list of files is not a finished upload either
        put(path.join(other, "index.html"), PAGE);
        rmSync(path.join(other, "build.json"));
        expect(await readTutorialPage()).toBeNull();
        put(path.join(other, "build.json"), buildList(LISTED));
        expect(await readTutorialPage()).not.toBeNull();
    });

    it("does not exist on a single-firm install", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const page = await getPage(new Request("http://localhost/tutorial"));
        expect(page.status).toBe(404);
        // plain, like any other address the install does not have: no SmartCare name, no "try again later"
        expect(await page.text()).toBe("Not found");
        expect((await fileRequest("tours.js")).status).toBe(404);
        expect((await fileRequest("a/001.webp")).status).toBe(404);
    });
});
