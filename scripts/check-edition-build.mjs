#!/usr/bin/env node
// Post-build check (CI and release pipeline). Usage:
//   node scripts/check-edition-build.mjs <saas|single-firm> [--allow-test-key]
// After `next build` it proves:
//  1. required-server-files.json records the expected SMARTCARE_EDITION in config.env.
//  2. The edition is really inlined: no compiled server or client file still reads `process.env.SMARTCARE_EDITION` at
//     runtime (lib/edition, the entitlements config and the storage config all go through lib/edition), the compiled
//     instrumentation and proxy/middleware entries (when they exist) are checked too, and the edition string is present
//     in the server chunks.
//  3. Unless --allow-test-key is given, none of these appears anywhere in .next: the placeholder marker
//     SMARTCARE_TEST_LICENSE_KEY_FINGERPRINT, the test key id sc-lic-test-1, or any line of the TEST public key PEM body
//     from tests/lic/fixtures/test-keys/test-public.pem. The test key is registered only when NODE_ENV is test.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

const MARKERS = ["SMARTCARE_TEST_LICENSE_KEY_FINGERPRINT", "sc-lic-test-1"]
const RUNTIME_READ = "process.env.SMARTCARE_EDITION"
const TEST_PUBLIC_KEY = "tests/lic/fixtures/test-keys/test-public.pem"
const [expected, ...flags] = process.argv.slice(2)
const allowTestKey = flags.includes("--allow-test-key")
const dir = process.env.NEXT_DIST_DIR || ".next"

if (expected !== "saas" && expected !== "single-firm") {
  console.error("usage: check-edition-build.mjs <saas|single-firm> [--allow-test-key]")
  process.exit(2)
}

const failures = []
const fail = (m) => failures.push(m)
const list = (a) => a.slice(0, 10).join("\n  ") + (a.length > 10 ? `\n  ... and ${a.length - 10} more` : "")

// 1. config.env
const required = JSON.parse(readFileSync(join(dir, "required-server-files.json"), "utf8"))
const inlined = required?.config?.env?.SMARTCARE_EDITION
if (inlined !== expected) fail(`build inlines SMARTCARE_EDITION=${JSON.stringify(inlined)}, expected ${expected}`)
else console.log(`ok: build inlines SMARTCARE_EDITION=${expected} in config.env`)

// Test public key body lines (base64, so they survive a bundler unchanged on a single line).
let keyLines = []
if (!allowTestKey) {
  if (!existsSync(TEST_PUBLIC_KEY)) fail(`${TEST_PUBLIC_KEY} not found; run from the repository root`)
  else {
    keyLines = readFileSync(TEST_PUBLIC_KEY, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("-----") && l.length >= 20)
    if (!keyLines.length) fail(`no key body found in ${TEST_PUBLIC_KEY}`)
  }
}
const needles = allowTestKey ? [] : [...MARKERS, ...keyLines]

// 2 and 3: one walk over the build output.
const runtimeReads = []
const needleHits = []
let serverHasEditionString = false
const isJs = (n) => /\.(js|mjs|cjs)$/.test(n)
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name)
    const s = statSync(p)
    if (s.isDirectory()) {
      // cache: build cache. dev: output of an earlier `next dev` in the same distDir, not part of the production build.
      if (name === "cache" || (d === dir && name === "dev")) continue
      walk(p)
      continue
    }
    if (s.size > 50 * 1024 * 1024) continue
    const buf = readFileSync(p)
    for (const n of needles) if (buf.includes(n)) needleHits.push(`${p}: ${n.length > 30 ? `${n.slice(0, 12)}... (test public key line)` : n}`)
    if (isJs(name)) {
      const text = buf.toString("utf8")
      if (text.includes(RUNTIME_READ)) runtimeReads.push(p)
      if (p.includes(`${join(dir, "server")}`) && text.includes("single-firm")) serverHasEditionString = true
    }
  }
}
walk(dir)

if (runtimeReads.length) fail(`${RUNTIME_READ} survives as a runtime read in:\n  ${list(runtimeReads)}`)
else console.log(`ok: no runtime read of ${RUNTIME_READ} in ${dir}`)
if (!serverHasEditionString) fail(`the edition string "single-firm" is not present in any server chunk (lib/edition not compiled in?)`)

// The entries named in the review must exist when their source exists, otherwise the walk proved nothing for them.
const entries = [
  ["instrumentation.ts", ["server/instrumentation.js"]],
  ["proxy.ts", ["server/middleware.js", "server/proxy.js"]],
]
for (const [src, outs] of entries) {
  if (!existsSync(src)) continue
  const found = outs.find((o) => existsSync(join(dir, o)))
  if (!found) fail(`${src} exists but no compiled entry found (${outs.join(" or ")}) in ${dir}`)
  else console.log(`ok: checked compiled entry ${found} for ${src}`)
}

if (!allowTestKey) {
  if (needleHits.length) fail(`test license key material found in a non-test build:\n  ${list(needleHits)}`)
  else console.log(`ok: no test key id, marker or test public key in ${dir}`)
}

if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`)
  process.exit(1)
}
