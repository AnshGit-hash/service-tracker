// Edition of this build (docs/ARCHITECTURE.md P2.9.1). Read at build time and inlined through `env` below, so
// `process.env.SMARTCARE_EDITION` is replaced by a constant in the compiled server and client code. Changing the
// runtime environment of a single-firm build therefore does not change the edition.
const EDITIONS = ["saas", "single-firm"]
const rawEdition = process.env.SMARTCARE_EDITION
const edition = rawEdition === undefined || rawEdition === "" ? "saas" : rawEdition
if (!EDITIONS.includes(edition)) {
  throw new Error(`SMARTCARE_EDITION must be one of ${EDITIONS.join(", ")} (got "${rawEdition}")`)
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // `next dev` must not write AGENTS.md / CLAUDE.md into the repo root (Next 16 option, default true).
  agentRules: false,
  // Self-contained server for the Docker package (Dockerfile sets SMARTCARE_STANDALONE=1): .next/standalone holds only the
  // traced runtime files. Off by default so the SaaS build and `next start` on smarttcare.com stay exactly as they were.
  ...(process.env.SMARTCARE_STANDALONE === "1" ? { output: "standalone" } : {}),
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  env: {
    SMARTCARE_EDITION: edition,
  },
}

export default nextConfig
