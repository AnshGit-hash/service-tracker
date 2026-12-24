// lib/tutorial.ts
// The public product tutorial at /tutorial (SaaS edition only): a self-playing walkthrough made of one page, one data file
// (tours.js) and screenshot sheets (a/001.webp ...). The files are generated outside this repository and hold about 80 MB of
// pictures, so they are not part of the build: they live in the folder TUTORIAL_DIR names and are read from disk on request.
// Nothing here needs a session: the tutorial is for anyone.

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/** Where the page is served. The player is told this address so that its files load from below it. */
export const TUTORIAL_PATH = "/tutorial";

/** The only files the tutorial has besides its page. Everything else is refused, which also rules out `..` and absolute paths. */
const ASSET = /^(?:tours\.js|a\/\d{3}\.webp)$/;

const CONTENT_TYPES: Record<string, string> = {
    ".js": "text/javascript; charset=utf-8",
    ".webp": "image/webp",
};

/** The page loads its data with this tag. It is rewritten so the data and the pictures load from below TUTORIAL_PATH. */
const DATA_TAG = '<script src="tours.js"></script>';

/** Written by the tutorial build beside its files: the build's id and a hash (sha1, hex) of every file that belongs to it. */
const MANIFEST = "build.json";

export interface TutorialFile {
    body: Buffer;
    contentType: string;
    /** Changes whenever the content changes. */
    etag: string;
    /**
     * The id of the tutorial build this file belongs to, when the file on disk has the content that build lists.
     * Absent while a new tutorial is being copied over an old one and this file has not been replaced yet.
     */
    build?: string;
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

let manifestRead: { key: string; manifest: Manifest } | null = null;

/** The build's own list of its files, or null when the folder holds no tutorial build. Read again only when it changes. */
async function readManifest(dir: string): Promise<Manifest | null> {
    const file = path.join(/* turbopackIgnore: true */ dir, MANIFEST);
    try {
        const stat = await fs.stat(/* turbopackIgnore: true */ file);
        const key = `${file}|${stat.size}|${stat.mtimeMs}`;
        if (manifestRead?.key === key) return manifestRead.manifest;
        const parsed: unknown = JSON.parse(await fs.readFile(/* turbopackIgnore: true */ file, "utf8"));
        const { id, files } = (parsed ?? {}) as Partial<Manifest>;
        // The id goes into the page and into addresses, so only plain characters are accepted.
        if (typeof id !== "string" || !/^[0-9a-z]{6,40}$/.test(id) || typeof files !== "object" || files === null) return null;
        manifestRead = { key, manifest: { id, files } };
        return manifestRead.manifest;
    } catch {
        return null;
    }
}

/** Hashes of files already read, by path, size and time of change, so a picture is hashed once and not on every request. */
const hashes = new Map<string, string>();

async function readWithTag(file: string): Promise<{ body: Buffer; tag: string; sha1: string } | null> {
    try {
        const [body, stat] = await Promise.all([fs.readFile(/* turbopackIgnore: true */ file), fs.stat(/* turbopackIgnore: true */ file)]);
        if (!stat.isFile()) return null;
        const tag = `${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}`;
        const key = `${file}|${tag}|${body.length}`;
        let sha1 = hashes.get(key);
        if (!sha1) {
            sha1 = createHash("sha1").update(body).digest("hex");
            if (hashes.size > 2000) hashes.clear();
            hashes.set(key, sha1);
        }
        return { body, tag, sha1 };
    } catch {
        // Not there (the folder was never uploaded, or a file is missing): the caller answers 404.
        return null;
    }
}

/** Whether the content read is what the build lists under this name. */
function belongs(manifest: Manifest, name: string, sha1: string): boolean {
    return Object.hasOwn(manifest.files, name) && manifest.files[name] === sha1;
}

/** One of the tutorial's own files, or null when the name is not one of them or the file is not on disk. */
export async function readTutorialAsset(name: string): Promise<TutorialFile | null> {
    if (!ASSET.test(name)) return null;
    const dir = tutorialDir();
    const [read, manifest] = await Promise.all([readWithTag(path.join(/* turbopackIgnore: true */ dir, ...name.split("/"))), readManifest(dir)]);
    if (!read) return null;
    const listed = manifest !== null && belongs(manifest, name, read.sha1);
    return { body: read.body, contentType: CONTENT_TYPES[path.extname(name)], etag: `"${read.tag}"`, build: listed ? manifest.id : undefined };
}

/**
 * The tutorial page, ready to serve at TUTORIAL_PATH, or null when the files are not on disk, are not a tutorial build, or the
 * page and its data are not (yet) the ones the build lists: half way through an upload the page must not play old or missing data.
 * The page is written to sit beside its files; here it is served from an address without a trailing slash, so it is told where
 * its files are, given the build's id so a rebuilt tutorial is never mixed with cached pictures, and given a link back to the site.
 */
export async function readTutorialPage(): Promise<TutorialFile | null> {
    const dir = tutorialDir();
    const [page, data, manifest] = await Promise.all([
        readWithTag(path.join(/* turbopackIgnore: true */ dir, "index.html")),
        readWithTag(path.join(/* turbopackIgnore: true */ dir, "tours.js")),
        readManifest(dir),
    ]);
    if (!page || !data || !manifest) return null;
    if (!belongs(manifest, "index.html", page.sha1) || !belongs(manifest, "tours.js", data.sha1)) return null;
    const html = page.body.toString("utf8");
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
    return { body, contentType: "text/html; charset=utf-8", etag, build: manifest.id };
}
