#!/usr/bin/env node
// Checks a file listing (one path per line on stdin) of the SmartCare image for things that must not ship (T-230):
// TypeScript sources, tests, source maps, env files, git data, and application source folders.
//
//   find /out -type f | node docker/verify-image-listing.mjs --root /out     (used by the Dockerfile `pack` stage)
//   docker/verify-image.sh <image>                                            (lists a built image and calls this)
//   node docker/verify-image-listing.mjs --self-test                          (rules unit check, no Docker needed)
//
// Exit 0 = clean, 1 = violations (printed), 2 = bad usage.
import { createInterface } from "node:readline"

// Rules apply to paths relative to the app root. node_modules packages are third-party runtime code: only source maps,
// TypeScript sources and test folders of the PROJECT are forbidden there too (the Dockerfile strips *.map and *.ts).
const isRouteOutput = (p) => /^\.next\/(?:standalone\/\.next\/)?server\/(?:app|pages)\//.test(p)

const RULES = [
  { name: "source map", test: (p) => /\.(?:js|mjs|cjs|css)\.map$/.test(p) || p.endsWith(".map") },
  { name: "TypeScript source", test: (p) => /\.(?:ts|tsx|mts|cts)$/.test(p) },
  { name: "TypeScript build info", test: (p) => p.endsWith(".tsbuildinfo") },
  // Next's compiled routes live under .next/server/app (and /pages): a URL segment named "test" there is a real route (for example
  // /api/setup/integrations/[kind]/test, "send a test message"), not test material. Everything else is judged by its path.
  { name: "test file", test: (p) => !p.startsWith("node_modules/") && !isRouteOutput(p) && /(^|\/)(tests?|__tests__|e2e)\//.test(p) },
  { name: "test file", test: (p) => !p.startsWith("node_modules/") && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(p) },
  { name: "fixture or certificate", test: (p) => !p.startsWith("node_modules/") && (/(^|\/)fixtures?\//.test(p) || /\.pem$/.test(p)) },
  { name: "env file", test: (p) => /(^|\/)\.env(\..*)?$/.test(p) && !p.endsWith(".env.example") },
  { name: "git data", test: (p) => /(^|\/)\.git(\/|$)/.test(p) || p.endsWith(".gitignore") && !p.startsWith("node_modules/") },
  { name: "project source folder", test: (p) => /^(app|lib|components|hooks|styles|scripts|docs|smart_care_flutter|design)\//.test(p) },
  { name: "license private key", test: (p) => /private\.pem$/.test(p) || /(^|\/)license-signing-key/.test(p) },
]

export function checkListing(paths, root = "") {
  const violations = []
  const prefix = root ? root.replace(/\/+$/, "") + "/" : ""
  for (const raw of paths) {
    const line = raw.trim()
    if (!line) continue
    const rel = prefix && line.startsWith(prefix) ? line.slice(prefix.length) : line.replace(/^\.?\//, "")
    for (const rule of RULES) if (rule.test(rel)) violations.push({ path: rel, rule: rule.name })
  }
  return violations
}

function selfTest() {
  const bad = ["app/page.tsx", "lib/x.ts", ".next/server/app/page.js.map", "tests/a.test.js", "foo.spec.js", ".env", ".env.local", ".git/HEAD",
    "node_modules/pkg/index.ts", "node_modules/pkg/index.js.map", "server.js.map", "components/ui/button.js", "scripts/lic/sign-license.js",
    "tests/lic/fixtures/test-keys/test-private.pem", "tsconfig.tsbuildinfo",
    "tests/lic/fixtures/x.ts", "tests/lic/fixtures/x.js", "foo.test.js", ".next/server/app/foo.test.js", "test/helper.js", "src/test/helper.js", "fixtures/data.json", "certs/server.pem"]
  const good = ["server.js", "package.json", ".next/server/app/page.js", ".next/static/chunks/a.js", ".next/BUILD_ID", "public/logo.png",
    "node_modules/canvas/build/Release/canvas.node", "node_modules/next/dist/server/next.js", ".env.example", "node_modules/foo/test/readme.js",
    ".next/server/app/api/setup/integrations/[kind]/test/route.js", ".next/server/app/api/setup/integrations/[kind]/test/route.js.nft.json",
    ".next/server/app/api/owner/settings/integrations/[kind]/test/route_client-reference-manifest.js", ".next/server/pages/api/test/index.js"]
  let ok = true
  for (const p of bad) if (!checkListing([p]).length) { console.error(`self-test: expected a violation for ${p}`); ok = false }
  for (const p of good) { const v = checkListing([p]); if (v.length) { console.error(`self-test: unexpected violation for ${p}: ${v[0].rule}`); ok = false } }
  if (!checkListing(["/app/lib/x.ts"], "/app").length) { console.error("self-test: --root prefix not stripped"); ok = false }
  console.log(ok ? "self-test ok" : "self-test FAILED")
  return ok ? 0 : 1
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes("--self-test")) return selfTest()
  const ri = args.indexOf("--root")
  const root = ri >= 0 ? args[ri + 1] : ""
  if (ri >= 0 && !root) { console.error("usage: ... | verify-image-listing.mjs [--root <dir>]"); return 2 }
  const paths = []
  for await (const line of createInterface({ input: process.stdin })) paths.push(line)
  if (!paths.some((p) => p.trim())) { console.error("FAIL: empty file listing (nothing to check)"); return 1 }
  const violations = checkListing(paths, root)
  if (violations.length) {
    const byRule = new Map()
    for (const v of violations) byRule.set(v.rule, [...(byRule.get(v.rule) ?? []), v.path])
    for (const [rule, list] of byRule) console.error(`FAIL: ${list.length} ${rule} file(s), e.g.\n  ${list.slice(0, 8).join("\n  ")}`)
    return 1
  }
  console.log(`ok: ${paths.filter((p) => p.trim()).length} files, no sources, tests, source maps, env files or git data`)
  return 0
}

main().then((c) => process.exit(c))
