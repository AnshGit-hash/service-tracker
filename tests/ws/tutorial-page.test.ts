import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, promises as fsPromises, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readTutorialAsset, readTutorialPage, tutorialDir } from "@/lib/tutorial";
import { GET as getPage } from "@/app/tutorial/route";
import { GET as getFile } from "@/app/tutorial/[...file]/route";
import { Header } from "@/components/homepage/header";

// The public tutorial at /tutorial (lib/tutorial.ts): its files are read from the folder TUTORIAL_DIR names, and nothing is
// served unless the build's own list (build.json) names it with exactly that content.
// These tests use a small stand-in folder, and files beside it that must never be served.

const PAGE = `<!DOCTYPE html><html><head><title>Walkthrough</title>
<meta name="claude:search" content="a note for another host">
</head><body><script src="tours.js"></script><script>start()</script></body></html>`;

const BUILD = "0a1b2c3d4e5f";
const DATA = "window.TOUR = {};";
const SHEET = Buffer.from("RIFFxxxxWEBP");
const SHEET_2 = "the new sheet";
const KEEP = "public, max-age=2592000, immutable";

// Each write gets its own time of change, so that a replaced file never looks like the one before it even when two writes of
// the same size land in the same millisecond.
let clock = Math.floor(Date.now() / 1000);
function put(file: string, body: string | Buffer): number {
    writeFileSync(file, body);
    clock += 2;
    utimesSync(file, clock, clock);
    return clock;
}
const sha1 = (body: string | Buffer) => createHash("sha1").update(body).digest("hex");
/** The build's own list, as the tutorial build writes it: its id and the sha1 of each file. */
const buildList = (files: Record<string, unknown>, id: string = BUILD) => JSON.stringify({ id, files });
const LISTED = { "index.html": sha1(PAGE), "tours.js": sha1(DATA), "a/001.webp": sha1(SHEET), "a/002.webp": sha1(SHEET_2) };

let root: string;
let dir: string;
const envBefore = { dir: process.env.TUTORIAL_DIR, edition: process.env.SMARTCARE_EDITION };

/** Puts the stand-in folder back to one whole build. */
function wholeFolder(): void {
    put(path.join(dir, "index.html"), PAGE);
    put(path.join(dir, "tours.js"), DATA);
    put(path.join(dir, "a", "001.webp"), SHEET);
    put(path.join(dir, "a", "002.webp"), SHEET_2);
    put(path.join(dir, "build.json"), buildList(LISTED));
}

beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "tutorial-test-"));
    dir = path.join(root, "files");
    mkdirSync(path.join(dir, "a"), { recursive: true });
    mkdirSync(path.join(dir, "x", "a"), { recursive: true });
    mkdirSync(path.join(root, "elsewhere", "a"), { recursive: true });
    wholeFolder();
    // in the folder, but not files of the build
    put(path.join(dir, "a", "notes.txt"), "not a tutorial file");
    put(path.join(dir, "a", "003.webp"), "a sheet left over from another build");
    put(path.join(dir, "tours.js.bak"), "a copy someone left");
    put(path.join(dir, "a", "001.webp.orig"), "a copy someone left");
    put(path.join(dir, "x", "tours.js"), "deeper in the folder");
    put(path.join(dir, "x", "a", "001.webp"), "deeper in the folder");
    // sheet names with the wrong number of digits or in capitals (on Windows the second is the same file as a/004.webp)
    mkdirSync(path.join(dir, "A"), { recursive: true });
    put(path.join(dir, "a", "0001.webp"), "four digits");
    put(path.join(dir, "A", "004.WEBP"), "capitals");
    // outside the folder, under names the tutorial uses
    put(path.join(root, "secret.txt"), "outside the tutorial folder");
    put(path.join(root, "elsewhere", "tours.js"), "outside the tutorial folder");
    put(path.join(root, "elsewhere", "a", "001.webp"), "outside the tutorial folder");
});

beforeEach(() => {
    process.env.TUTORIAL_DIR = dir;
    // SaaS, whatever the shell that runs the tests has set
    delete process.env.SMARTCARE_EDITION;
});

afterEach(() => {
    vi.restoreAllMocks();
    process.env.TUTORIAL_DIR = dir;
    wholeFolder();
});

afterAll(() => {
    if (envBefore.dir === undefined) delete process.env.TUTORIAL_DIR;
    else process.env.TUTORIAL_DIR = envBefore.dir;
    if (envBefore.edition === undefined) delete process.env.SMARTCARE_EDITION;
    else process.env.SMARTCARE_EDITION = envBefore.edition;
    rmSync(root, { recursive: true, force: true });
});

const fileRequest = (name: string, init?: RequestInit) =>
    getFile(new Request(`http://localhost/tutorial/${name}`, init), { params: Promise.resolve({ file: name.split("?")[0].split("/") }) });
const pageRequest = (init?: RequestInit) => getPage(new Request("http://localhost/tutorial", init));
const text = async (file: Awaited<ReturnType<typeof readTutorialAsset>>) => (await file?.read())?.toString();

describe("tutorial files", () => {
    it("serves the data file and the screenshot sheets with their types", async () => {
        const data = await readTutorialAsset("tours.js");
        expect(data?.contentType).toBe("text/javascript; charset=utf-8");
        expect(await text(data)).toBe(DATA);
        expect(data?.build).toBe(BUILD);
        const sheet = await readTutorialAsset("a/001.webp");
        expect(sheet?.contentType).toBe("image/webp");
        expect(await text(sheet)).toBe(SHEET.toString());
        expect(sheet?.build).toBe(BUILD);
    });

    it("refuses every other name, including ways out of the folder", async () => {
        const refused = [
            "index.html", "build.json", "a/notes.txt", "a/1.webp", "a/0001.webp", "A/001.WEBP", "a/001.webp/x", "tours.js/x",
            "../secret.txt", "a/../../secret.txt", "..\\secret.txt", "a\\001.webp", "/etc/passwd", path.join(root, "secret.txt"),
            "a/001.webp\0.js", "tours.js\n", "", "a/", "a",
            // an allowed name behind something else, or with something after it: each of these files exists
            "../elsewhere/tours.js", "../elsewhere/a/001.webp", "x/../tours.js", "x/tours.js", "x/a/001.webp", "tours.js.bak", "a/001.webp.orig",
        ];
        for (const name of refused) expect(await readTutorialAsset(name), name).toBeNull();
        // the same holds when the build's list names them (a list is not a way to open other files)
        put(path.join(dir, "build.json"), buildList({
            ...LISTED, "../elsewhere/tours.js": sha1("outside the tutorial folder"), "x/tours.js": sha1("deeper in the folder"),
            "tours.js.bak": sha1("a copy someone left"), "a/notes.txt": sha1("not a tutorial file"), "build.json": "x",
            "a/0001.webp": sha1("four digits"), "A/004.WEBP": sha1("capitals"),
        }));
        for (const name of ["../elsewhere/tours.js", "x/tours.js", "tours.js.bak", "a/notes.txt", "build.json", "a/0001.webp", "A/004.WEBP"]) {
            expect(await readTutorialAsset(name), name).toBeNull();
        }
    });

    it("answers 404 for a refused name and 200 for a real one", async () => {
        const missing = await fileRequest("../secret.txt");
        expect(missing.status).toBe(404);
        expect(await missing.text()).toBe("Not found");
        // a 404 is never kept: the file may only be missing while a tutorial is being copied in
        expect(missing.headers.get("cache-control")).toBe("no-store");
        const sheet = await fileRequest("a/001.webp");
        expect(sheet.status).toBe(200);
        expect(sheet.headers.get("content-type")).toBe("image/webp");
        expect(sheet.headers.get("x-content-type-options")).toBe("nosniff");
        expect(Buffer.from(await sheet.arrayBuffer()).toString()).toBe("RIFFxxxxWEBP");
    });

    it("serves nothing the build does not list: no list at all, or a file left over from another build", async () => {
        // a sheet that is on disk but in no list
        expect(await readTutorialAsset("a/003.webp")).toBeNull();
        expect((await fileRequest("a/003.webp")).status).toBe(404);
        // a folder whose build wrote no list (the tutorial build withholds it when its own checks fail)
        rmSync(path.join(dir, "build.json"));
        for (const name of ["tours.js", "a/001.webp", `tours.js?v=${BUILD}`]) {
            const res = await fileRequest(name);
            expect(res.status, name).toBe(404);
            expect(res.headers.get("cache-control"), name).toBe("no-store");
        }
        expect(await readTutorialPage()).toBeNull();
    });

    it("serves a listed file only with the content the build lists", async () => {
        // an old file the copy of the new build has not replaced yet: exactly the size of the new one, other content
        expect("the old sheet".length).toBe(SHEET_2.length);
        const before = (await fileRequest("a/002.webp")).headers.get("etag");
        put(path.join(dir, "a", "002.webp"), "the old sheet");
        const stale = await fileRequest(`a/002.webp?v=${BUILD}`);
        expect(stale.status).toBe(404);
        expect(stale.headers.get("cache-control")).toBe("no-store");
        // a browser that holds the listed version is not told "unchanged" while the file on disk is another one
        expect((await fileRequest("a/002.webp", { headers: { "if-none-match": before! } })).status).toBe(404);
        // once the new file has arrived it is served, and may be kept
        put(path.join(dir, "a", "002.webp"), SHEET_2);
        const fresh = await fileRequest(`a/002.webp?v=${BUILD}`);
        expect(fresh.status).toBe(200);
        expect(fresh.headers.get("cache-control")).toBe(KEEP);
        expect(fresh.headers.get("etag")).toBe(before);
    });

    it("notices a replaced file even when its size and its time of last write are the same", async () => {
        const sheet = path.join(dir, "a", "002.webp");
        // seen once, so its hash is remembered
        const written = put(sheet, SHEET_2);
        const before = (await fileRequest("a/002.webp")).headers.get("etag")!;
        expect(await readTutorialPage()).not.toBeNull();
        // a copy that keeps times: another file of the same size, with the same time of last write, moved into its place
        const copy = path.join(dir, "a", "002.webp.incoming");
        writeFileSync(copy, "the old sheet");
        utimesSync(copy, written, written);
        renameSync(copy, sheet);
        expect((await fileRequest("a/002.webp", { headers: { "if-none-match": before } })).status).toBe(404);
        expect((await fileRequest("a/002.webp")).status).toBe(404);
        expect(await readTutorialPage()).toBeNull();
    });

    it("does not send a file that is replaced between being found and being read", async () => {
        const found = await readTutorialAsset("a/002.webp");
        expect(found).not.toBeNull();
        put(path.join(dir, "a", "002.webp"), "the old sheet");
        expect(await found!.read()).toBeNull();
        put(path.join(dir, "a", "002.webp"), SHEET_2);
        // the same through the address: found with its remembered hash, then the read gives other content
        expect((await fileRequest("a/002.webp")).status).toBe(200);
        vi.spyOn(fsPromises, "readFile").mockResolvedValueOnce(Buffer.from("something else"));
        const raced = await fileRequest(`a/002.webp?v=${BUILD}`);
        expect(raced.status).toBe(404);
        expect(raced.headers.get("cache-control")).toBe("no-store");
        // and for the page: the whole folder was found to match, then the page file reads differently
        expect(await readTutorialPage()).not.toBeNull();
        vi.spyOn(fsPromises, "readFile").mockResolvedValueOnce(Buffer.from(PAGE.replace("Walkthrough", "Another page")));
        expect(await readTutorialPage()).toBeNull();
    });

    it("serves nothing when the build's list is unusable", async () => {
        const lists = [
            `{"id":"${BUILD}","files":["a/001.webp"]}`, `{"id":"${BUILD}","files":{"a/001.webp":12}}`, `{"id":"${BUILD}"`, "",
            `{"id":"${BUILD}"}`, `{"id":"${BUILD}","files":null}`, "null", "[]", buildList({}),
        ];
        for (const list of lists) {
            put(path.join(dir, "build.json"), list);
            expect((await fileRequest(`a/001.webp?v=${BUILD}`)).status, list).toBe(404);
            expect(await readTutorialPage(), list).toBeNull();
        }
        // an unusable list is read once, not again for every request
        put(path.join(dir, "build.json"), `{"id":"${BUILD}","files":null}`);
        expect((await fileRequest("a/001.webp")).status).toBe(404);
        const reads = vi.spyOn(fsPromises, "readFile");
        expect((await fileRequest("a/001.webp")).status).toBe(404);
        expect((await fileRequest("tours.js")).status).toBe(404);
        expect(reads).not.toHaveBeenCalled();
        reads.mockRestore();
        // a list far larger than any real one is not read at all
        put(path.join(dir, "build.json"), buildList({ ...LISTED, padding: "x".repeat(1024 * 1024) }));
        const big = vi.spyOn(fsPromises, "readFile");
        expect((await fileRequest("a/001.webp")).status).toBe(404);
        expect(big).not.toHaveBeenCalled();
    });

    it("lets a file be kept for long only under the address of the build it belongs to", async () => {
        expect((await fileRequest(`a/001.webp?v=${BUILD}`)).headers.get("cache-control")).toBe(KEEP);
        expect((await fileRequest(`tours.js?v=${BUILD}`)).headers.get("cache-control")).toBe(KEEP);
        // without a version: served, and checked with the server every time
        const plain = await fileRequest("a/001.webp");
        expect(plain.status).toBe(200);
        expect(plain.headers.get("cache-control")).toBe("no-cache");
    });

    it("does not answer another build's address with this build's file", async () => {
        // a page of an earlier build that is still open asks with that build's id
        const etag = (await fileRequest("a/001.webp")).headers.get("etag")!;
        for (const name of ["a/001.webp?v=abc", "a/001.webp?v=", "a/001.webp?v=undefined", `a/001.webp?v=x&v=${BUILD}`, "tours.js?v=ffffffffffff"]) {
            const res = await fileRequest(name, { headers: { "if-none-match": etag } });
            expect(res.status, name).toBe(404);
            expect(res.headers.get("cache-control"), name).toBe("no-store");
        }
    });

    it("tags a file by its content", async () => {
        const data = (await fileRequest("tours.js")).headers.get("etag")!;
        const sheet = (await fileRequest("a/001.webp")).headers.get("etag")!;
        expect(data).toBe(`"${sha1(DATA).slice(0, 27)}"`);
        expect(sheet).toBe(`"${sha1(SHEET).slice(0, 27)}"`);
        // a new build with other data of the same length: another tag
        const other = DATA.replace("{}", "[]");
        put(path.join(dir, "tours.js"), other);
        put(path.join(dir, "build.json"), buildList({ ...LISTED, "tours.js": sha1(other) }));
        const changed = await fileRequest("tours.js", { headers: { "if-none-match": data } });
        expect(changed.status).toBe(200);
        expect(changed.headers.get("etag")).not.toBe(data);
        expect(await changed.text()).toBe(other);
    });

    it("answers 304 when the browser already has this version", async () => {
        const first = await fileRequest("tours.js");
        const etag = first.headers.get("etag")!;
        const again = await fileRequest(`tours.js?v=${BUILD}`, { headers: { "if-none-match": etag } });
        expect(again.status).toBe(304);
        expect(await again.text()).toBe("");
        // the 304 carries what a cache needs to go on keeping the file
        expect(again.headers.get("etag")).toBe(etag);
        expect(again.headers.get("cache-control")).toBe(KEEP);
        expect(again.headers.get("x-content-type-options")).toBe("nosniff");
        const other = await fileRequest("tours.js", { headers: { "if-none-match": '"something-else"' } });
        expect(other.status).toBe(200);
        // "unchanged" is answered from what is remembered about the file: it is not read again
        const sheetTag = (await fileRequest("a/001.webp")).headers.get("etag")!;
        const reads = vi.spyOn(fsPromises, "readFile");
        expect((await fileRequest("tours.js", { headers: { "if-none-match": etag } })).status).toBe(304);
        expect((await fileRequest(`a/001.webp?v=${BUILD}`, { headers: { "if-none-match": sheetTag } })).status).toBe(304);
        expect(reads).not.toHaveBeenCalled();
        reads.mockRestore();
        // a cache in front of the app marks the tag as weak when it compresses, or lists several
        for (const sent of [`W/${etag}`, `"x", W/${etag}`, etag.replace(/"$/, '-gzip"'), "*"]) {
            expect((await fileRequest("tours.js", { headers: { "if-none-match": sent } })).status, sent).toBe(304);
        }
    });
});

describe("tutorial page", () => {
    it("is told where its files are, which version they are, and how to get back to the site", async () => {
        const page = await readTutorialPage();
        const html = (await page!.read())!.toString();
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
        const res = await pageRequest();
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
        expect(res.headers.get("cache-control")).toBe("no-cache");
        expect(await res.text()).toContain("/tutorial/tours.js?v=");
        const again = await pageRequest({ headers: { "if-none-match": `W/${res.headers.get("etag")}` } });
        expect(again.status).toBe(304);
    });

    it("has a tag made from the page as sent, so it changes with what the site adds and not only with the files", async () => {
        const page = (await readTutorialPage())!;
        const body = (await page.read())!;
        expect(page.etag).toBe(`"${createHash("sha1").update(body).digest("base64url").slice(0, 20)}"`);
        put(path.join(dir, "build.json"), buildList(LISTED, "ffffffffffff"));
        const other = (await readTutorialPage())!;
        expect((await other.read())!.toString()).toContain('"TOUR_VER":"ffffffffffff"');
        expect(other.etag).not.toBe(page.etag);
    });

    it("is not served half way through an upload: every file must be the one the build lists", async () => {
        const notHere = async (what: string) => {
            expect(await readTutorialPage(), what).toBeNull();
            const res = await pageRequest();
            expect(res.status, what).toBe(404);
            expect(res.headers.get("cache-control"), what).toBe("no-store");
        };
        // the data file is still the old one (same length, other content)
        put(path.join(dir, "tours.js"), DATA.replace("{}", "[]"));
        await notHere("old data");
        put(path.join(dir, "tours.js"), DATA);
        expect(await readTutorialPage()).not.toBeNull();
        // the page file is an older player
        put(path.join(dir, "index.html"), PAGE.replace("Walkthrough", "Walkthrougs"));
        await notHere("old page");
        put(path.join(dir, "index.html"), PAGE);
        // one sheet is still the old one, or has not arrived
        put(path.join(dir, "a", "002.webp"), "the old sheet");
        await notHere("old sheet");
        rmSync(path.join(dir, "a", "002.webp"));
        await notHere("missing sheet");
        put(path.join(dir, "a", "002.webp"), SHEET_2);
        expect(await readTutorialPage()).not.toBeNull();
        // the list must name the page and the data, and nothing that is not a tutorial file
        for (const files of [
            { "tours.js": LISTED["tours.js"], "a/001.webp": LISTED["a/001.webp"] },
            { "index.html": LISTED["index.html"], "a/001.webp": LISTED["a/001.webp"] },
            { ...LISTED, "a/notes.txt": sha1("not a tutorial file") },
        ]) {
            put(path.join(dir, "build.json"), buildList(files));
            await notHere(Object.keys(files).join(","));
        }
    });

    it("checks every listed file of a real-sized build, not only the first few", async () => {
        const sheets = Array.from({ length: 30 }, (_, i) => `a/${String(i + 101).padStart(3, "0")}.webp`);
        const content = (name: string) => `sheet ${name}`;
        for (const name of sheets) put(path.join(dir, ...name.split("/")), content(name));
        put(path.join(dir, "build.json"), buildList({ ...LISTED, ...Object.fromEntries(sheets.map((name) => [name, sha1(content(name))])) }));
        expect(await readTutorialPage()).not.toBeNull();
        // one wrong sheet anywhere in the list keeps the page back: the 5th, the 9th, one in the middle, the last
        for (const at of [0, 4, 5, 12, 20, 29]) {
            const file = path.join(dir, ...sheets[at].split("/"));
            put(file, content(sheets[at]).replace("sheet", "SHEET"));
            expect(await readTutorialPage(), sheets[at]).toBeNull();
            put(file, content(sheets[at]));
            expect(await readTutorialPage(), sheets[at]).not.toBeNull();
        }
        for (const name of sheets) rmSync(path.join(dir, ...name.split("/")));
    });

    it("refuses a build list whose id could not go safely into the page", async () => {
        expect(await readTutorialPage()).not.toBeNull();
        for (const id of ['"></script><script>alert(1)</script>', "ab", "A1B2C3D4", "a".repeat(41), 12345678]) {
            put(path.join(dir, "build.json"), JSON.stringify({ id, files: LISTED }));
            expect(await readTutorialPage(), String(id)).toBeNull();
            expect((await fileRequest("tours.js")).status, String(id)).toBe(404);
        }
    });

    it("answers 404 with a plain page when the files are not on the server", async () => {
        process.env.TUTORIAL_DIR = path.join(root, "nowhere");
        expect(await readTutorialPage()).toBeNull();
        const res = await pageRequest();
        expect(res.status).toBe(404);
        expect(res.headers.get("cache-control")).toBe("no-store");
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
        put(path.join(other, "build.json"), buildList({ "index.html": sha1(PAGE), "tours.js": sha1(DATA) }));
        expect(await readTutorialPage()).not.toBeNull();
    });

    it("looks in the folder TUTORIAL_DIR names, and in tutorial-files of the working directory when it is not set", () => {
        expect(tutorialDir()).toBe(path.resolve(dir));
        for (const unset of [undefined, ""]) {
            if (unset === undefined) delete process.env.TUTORIAL_DIR;
            else process.env.TUTORIAL_DIR = unset;
            expect(tutorialDir()).toBe(path.resolve("tutorial-files"));
        }
    });
});

describe("single-firm install", () => {
    it("has no tutorial: a plain 404 for the page and its files", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const page = await pageRequest();
        expect(page.status).toBe(404);
        // plain, like any other address the install does not have: no SmartCare name, no "try again later"
        expect(await page.text()).toBe("Not found");
        expect((await fileRequest("tours.js")).status).toBe(404);
        expect((await fileRequest("a/001.webp")).status).toBe(404);
    });

    it("shows no Tutorial button on the public header; SaaS shows one for desktop and one for phones", () => {
        const links = (html: string) => [...html.matchAll(/<a ([^>]*href="\/tutorial"[^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, inside]) => ({ attrs, inside }));
        const saas = links(renderToStaticMarkup(createElement(Header)));
        expect(saas).toHaveLength(2);
        // the phone copy hides its word on the narrowest screens and shows only the icon, so that copy carries the name
        const iconOnly = (link: { inside: string }) => link.inside.includes("hidden min-[380px]:inline");
        expect(saas.filter(iconOnly)).toHaveLength(1);
        for (const link of saas) expect(link.attrs.includes('aria-label="Tutorial"'), link.attrs).toBe(iconOnly(link));
        for (const link of saas) expect(link.inside).toContain("Tutorial");
        process.env.SMARTCARE_EDITION = "single-firm";
        const single = renderToStaticMarkup(createElement(Header));
        expect(single).not.toContain("/tutorial");
        expect(single).not.toContain("Tutorial");
    });

    it("shows no Tutorial link on the sign-in screen", () => {
        // read as text: the sign-in screen needs a browser to render. Found from this file's place, not the working directory.
        const src = readFileSync(fileURLToPath(new URL("../../components/login-form.tsx", import.meta.url)), "utf8");
        // the address appears once in the code, however it is quoted, and that one link sits inside the SaaS-only block
        expect(src.match(/["'`]\/tutorial["'`/?#]/g)).toHaveLength(1);
        expect(src).toMatch(/\{!brand\.singleFirm && \(\s*(?:\/\/[^\n]*\n\s*)*<a\s+href="\/tutorial"/);
    });
});
