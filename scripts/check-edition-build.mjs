#!/usr/bin/env node
// Post-build check (CI and release pipeline). Usage:
//   node scripts/check-edition-build.mjs <saas|single-firm> [--allow-test-key]
// 1. The edition inlined into the build (.next/required-server-files.json, config.env) matches the expected one.
// 2. Unless --allow-test-key is given, none of the marker strings below (placeholder fingerprint marker, test key id) may appear anywhere in .next (the test license
//    key fingerprint must never ship in a non-test build, ARCHITECTURE P2.10.2 / P2.13). The marker is a placeholder
//    until the test key exists; the test key module must embed this exact string next to its fingerprint.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

const MARKERS = ["SMARTCARE_TEST_LICENSE_KEY_FINGERPRINT", "sc-lic-test-1"]
const [expected, ...flags] = process.argv.slice(2)
const allowTestKey = flags.includes("--allow-test-key")
const dir = process.env.NEXT_DIST_DIR || ".next"

if (expected !== "saas" && expected !== "single-firm") {
  console.error("usage: check-edition-build.mjs <saas|single-firm> [--allow-test-key]")
  process.exit(2)
}

const required = JSON.parse(readFileSync(join(dir, "required-server-files.json"), "utf8"))
const inlined = required?.config?.env?.SMARTCARE_EDITION
if (inlined !== expected) {
  console.error(`FAIL: build inlines SMARTCARE_EDITION=${JSON.stringify(inlined)}, expected ${expected}`)
  process.exit(1)
}
console.log(`ok: build inlines SMARTCARE_EDITION=${expected}`)

if (!allowTestKey) {
  const hits = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const s = statSync(p)
      if (s.isDirectory()) {
        if (name === "cache") continue
        walk(p)
      } else if (s.size < 50 * 1024 * 1024 && (() => { const b = readFileSync(p); return MARKERS.some((m) => b.includes(m)) })()) {
        hits.push(p)
      }
    }
  }
  walk(dir)
  if (hits.length) {
    console.error(`FAIL: ${MARKERS.join(" / ")} found in a non-test build:\n${hits.join("\n")}`)
    process.exit(1)
  }
  console.log(`ok: ${MARKERS.join(" / ")} not present in ${dir}`)
}
