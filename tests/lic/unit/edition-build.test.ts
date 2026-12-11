import { afterEach, describe, expect, it } from "vitest"

// T-185: SMARTCARE_EDITION is inlined at build time by next.config.mjs (ARCHITECTURE P2.9.1).
async function loadConfig(value: string | undefined) {
  const prev = process.env.SMARTCARE_EDITION
  if (value === undefined) delete process.env.SMARTCARE_EDITION
  else process.env.SMARTCARE_EDITION = value
  try {
    // @ts-expect-error plain .mjs without types
    const mod = await import(/* @vite-ignore */ `../../../next.config.mjs?e=${Math.random()}`)
    return mod.default as { env: { SMARTCARE_EDITION: string } }
  } finally {
    if (prev === undefined) delete process.env.SMARTCARE_EDITION
    else process.env.SMARTCARE_EDITION = prev
  }
}

describe("edition build inlining", () => {
  afterEach(() => undefined)

  it("defaults to saas when unset or empty", async () => {
    expect((await loadConfig(undefined)).env.SMARTCARE_EDITION).toBe("saas")
    expect((await loadConfig("")).env.SMARTCARE_EDITION).toBe("saas")
  })

  it("inlines single-firm as a constant captured at config load", async () => {
    const cfg = await loadConfig("single-firm")
    expect(cfg.env.SMARTCARE_EDITION).toBe("single-firm")
    // Changing the runtime env afterwards does not change what was inlined.
    process.env.SMARTCARE_EDITION = "saas"
    expect(cfg.env.SMARTCARE_EDITION).toBe("single-firm")
    delete process.env.SMARTCARE_EDITION
  })

  it("rejects unknown editions", async () => {
    await expect(loadConfig("enterprise")).rejects.toThrow(/SMARTCARE_EDITION/)
  })
})
