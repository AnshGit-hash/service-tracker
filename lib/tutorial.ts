// lib/tutorial.ts
// The public product tutorial at /tutorial (SaaS edition only): a self-playing walkthrough made of one page, one data file
// (tours.js) and screenshot sheets (a/001.webp ...). The files are generated outside this repository and hold about 80 MB of
// pictures, so they are not part of the build: they live in the folder TUTORIAL_DIR names and are read from disk on request.
// Nothing here needs a session: the tutorial is for anyone.
//
// The one rule: the tutorial build writes build.json beside its files (its id and the sha1 of every file), and nothing is served
// unless it is in that list with exactly that content. The page is served only when the whole folder matches the list. So a folder
// without the list, a file left over from another build, and a folder half way through an upload all answer 404, never old or
// mixed content.

import { createHash } from "node:crypto";
import { promises as fs, type Stats } from "node:fs";
import path from "node:path";

/** Where the page is served. The player is told this address so that its files load from below it. */
export const TUTORIAL_PATH = "/tutorial";

/** The only files the tutorial has besides its page. Everything else is refused, which also rules out `..` and absolute paths. */
const ASSET = /^(?:tours\.js|a\/\d{3}\.webp)$/;
const PAGE = "index.html";
const DATA = "tours.js";

const CONTENT_TYPES: Record<string, string> = {
    ".js": "text/javascript; charset=utf-8",
    ".webp": "image/webp",
};

/** The page loads its data with this tag. It is rewritten so the data and the pictures load from below TUTORIAL_PATH. */
const DATA_TAG = '<script src="tours.js"></script>';

/** Written by the tutorial build beside its files: the build's id and a hash (sha1, hex) of every file that belongs to it. */
const MANIFEST = "build.json";

export interface TutorialFile {
    contentType: string;
    /** Changes whenever the content changes. */
    etag: string;
    /** The id of the tutorial build this file belongs to. */
    build: string;
    /** The content, or null when the file changed on disk after it was found (a new tutorial is being copied in right now). */
    read(): Promise<Buffer | null>;
}

interface Manifest {
    id: string;
    files: Record<string, string>;
}

// turbopackIgnore, here and on every read below: the folder comes from the environment. Without the hint Next can trace the
// whole project into a standalone build (scripts/check-edition-build.mjs, step 4).
export function tutorialDir(): string {
    return path.resolve(/* turbopackIgnore: true */ process.env.TUTORIAL_DIR || "tutorial-files");
}

/** Tells one version of a file from the next. The change time and file number are included because a copy can set the time of last write back, but not those. */
const version = (file: string, stat: Stats) => `${file}|${stat.size}|${stat.mtimeMs}|${stat.ctimeMs}|${stat.ino}`;

/** A real list is about 18 KB (it can name at most 1001 files). Anything far larger is not a tutorial build's list and is not read. */
const MANIFEST_MAX_BYTES = 1024 * 1024;

/** What the list file says, or null when it is not a usable list. */
function parseManifest(text: string): Manifest | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return null;
    }
    const { id, files } = (parsed ?? {}) as Partial<Manifest>;
    // The id goes into the page and into addresses, so only plain characters are accepted.
    if (typeof id !== "string" || !/^[0-9a-z]{6,40}$/.test(id)) return null;
    if (typeof files !== "object" || files === null || Array.isArray(files)) return null;
    return { id, files };
}

let manifestRead: { key: string; manifest: Manifest | null } | null = null;

/**
 * The build's own list of its files, or null when the folder holds no usable one. Read again only when the file changes:
 * an unusable list is remembered as well, so it is not read and parsed again on every request.
 */
async function readManifest(dir: string): Promise<Manifest | null> {
    const file = path.join(/* turbopackIgnore: true */ dir, MANIFEST);
    try {
        const stat = await fs.stat(/* turbopackIgnore: true */ file);
        const key = version(file, stat);
        if (manifestRead?.key === key) return manifestRead.manifest;
        const manifest = stat.isFile() && stat.size <= MANIFEST_MAX_BYTES ? parseManifest(await fs.readFile(/* turbopackIgnore: true */ file, "utf8")) : null;
        manifestRead = { key, manifest };
        return manifest;
    } catch {
        return null;
    }
}

/** What the build lists for this name, or undefined when the name is not in its list. */
function listed(manifest: Manifest, name: string): string | undefined {
    const sha1 = Object.hasOwn(manifest.files, name) ? manifest.files[name] : undefined;
    return typeof sha1 === "string" ? sha1 : undefined;
}

const sha1Of = (body: Buffer) => createHash("sha1").update(body).digest("hex");

/** Hashes already worked out, by version of the file, so a picture is read for its hash once and not on every request. */
const hashes = new Map<string, string>();

/** The hash of a file's content, or null when it is not a readable file. */
async function hashOnDisk(file: string): Promise<string | null> {
    try {
        const stat = await fs.stat(/* turbopackIgnore: true */ file);
        if (!stat.isFile()) return null;
        const key = version(file, stat);
        const known = hashes.get(key);
        if (known) return known;
        const sha1 = sha1Of(await fs.readFile(/* turbopackIgnore: true */ file));
        // Only remembered when the file did not change while it was read.
        if (version(file, await fs.stat(/* turbopackIgnore: true */ file)) === key) {
            if (hashes.size > 4000) hashes.clear();
            hashes.set(key, sha1);
        }
        return sha1;
    } catch {
        // Not there (the folder was never uploaded, or a file is missing): the caller answers 404.
        return null;
    }
}

/** The content of a file, only if it is exactly what the build lists. Checked on what was read, not on what was remembered. */
async function readIfListed(file: string, sha1: string): Promise<Buffer | null> {
    try {
        const body = await fs.readFile(/* turbopackIgnore: true */ file);
        return sha1Of(body) === sha1 ? body : null;
    } catch {
        return null;
    }
}

const inDir = (dir: string, name: string) => path.join(/* turbopackIgnore: true */ dir, ...name.split("/"));

/**
 * Whether the folder is the whole build its list describes: the page, the data and every sheet, each with the listed content,
 * and nothing in the list that is not a tutorial file.
 */
async function wholeBuild(dir: string, manifest: Manifest): Promise<boolean> {
    const names = Object.keys(manifest.files);
    if (!names.includes(PAGE) || !names.includes(DATA)) return false;
    if (names.some((name) => name !== PAGE && !ASSET.test(name))) return false;
    // A few at a time: the first check after a start reads every sheet once, and they should not all be in memory together.
    for (let i = 0; i < names.length; i += 8) {
        const found = await Promise.all(names.slice(i, i + 8).map((name) => hashOnDisk(inDir(dir, name))));
        if (found.some((sha1, k) => sha1 === null || sha1 !== listed(manifest, names[i + k]))) return false;
    }
    return true;
}

/**
 * One of the tutorial's own files (the data, or a screenshot sheet). Null when the name is not one of them, the build does not
 * list it, or the file on disk is missing or is not the one the build lists.
 */
export async function readTutorialAsset(name: string): Promise<TutorialFile | null> {
    if (!ASSET.test(name)) return null;
    const dir = tutorialDir();
    const manifest = await readManifest(dir);
    const sha1 = manifest ? listed(manifest, name) : undefined;
    if (!manifest || !sha1) return null;
    const file = inDir(dir, name);
    if ((await hashOnDisk(file)) !== sha1) return null;
    // The tag is the content's own hash: a browser asking "has this changed" can be answered without reading the file again.
    return { contentType: CONTENT_TYPES[path.extname(name)], etag: `"${sha1.slice(0, 27)}"`, build: manifest.id, read: () => readIfListed(file, sha1) };
}

/**
 * The tutorial page, ready to serve at TUTORIAL_PATH, or null when the folder is not (yet) one whole tutorial build.
 * The page is written to sit beside its files; here it is served from an address without a trailing slash, so it is told where
 * its files are, given the build's id so a rebuilt tutorial is never mixed with cached pictures, and given a link back to the site.
 */
export async function readTutorialPage(): Promise<TutorialFile | null> {
    const dir = tutorialDir();
    const manifest = await readManifest(dir);
    const sha1 = manifest ? listed(manifest, PAGE) : undefined;
    if (!manifest || !sha1 || !(await wholeBuild(dir, manifest))) return null;
    const page = await readIfListed(inDir(dir, PAGE), sha1);
    if (!page) return null;
    const html = page.toString("utf8");
    if (html.split(DATA_TAG).length !== 2) return null;
    const settings = {
        TOUR_BASE: `${TUTORIAL_PATH}/`,
        TOUR_VER: manifest.id,
        TOUR_HOME: { href: "/home", label: "SmartCare home" },
    };
    const boot = `<script>Object.assign(window, ${JSON.stringify(settings)});</script>`
        + `<script src="${TUTORIAL_PATH}/tours.js?v=${manifest.id}"></script>`;
    const body = Buffer.from(html
        // a note for another tool that can also host this page; it means nothing on this site
        .replace(/<meta name="claude:search"[^>]*>\s*/, "")
        .replace("</title>", `</title>\n<meta name="description" content="Watch how every SmartCare feature works, step by step, on the real screens.">\n<link rel="icon" href="/icon.png" type="image/png">`)
        .replace(DATA_TAG, () => boot), "utf8");
    // From the page as sent, so a release that changes what is added here is not mistaken for the page a browser already has.
    const etag = `"${createHash("sha1").update(body).digest("base64url").slice(0, 20)}"`;
    return { contentType: "text/html; charset=utf-8", etag, build: manifest.id, read: async () => body };
}
