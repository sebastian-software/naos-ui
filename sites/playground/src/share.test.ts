import { describe, expect, it } from "vitest"

import {
  buildShareUrl,
  decodeSource,
  encodeSource,
  loadDraft,
  readSharedSource,
  saveDraft,
} from "./share"

const original = "export function Counter() {\n  return <p>0</p>\n}\n"
const edited = "export function Counter() {\n  return <p>Grüße · 👋 `tick`</p>\n}\n"

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

describe("playground share links", () => {
  it("round-trips edited source through a URL-safe hash", async () => {
    const encoded = await encodeSource(edited)
    expect(encoded).toMatch(/^[\w-]+$/)
    expect(await decodeSource(encoded)).toBe(edited)
  })

  it("puts edited code in the link and leaves an unedited example plain", async () => {
    const base = new URL("https://naos-ui.dev/playground/?example=feedback#code=stale")
    const plain = await buildShareUrl(base, "counter", original, original)
    expect(plain.href).toBe("https://naos-ui.dev/playground/?example=counter")

    const shared = await buildShareUrl(base, "counter", edited, original)
    expect(shared.searchParams.get("example")).toBe("counter")
    expect(await readSharedSource(shared)).toBe(edited)
  })

  it("ignores a missing or damaged code payload", async () => {
    expect(await readSharedSource(new URL("https://naos-ui.dev/playground/"))).toBeNull()
    expect(await readSharedSource(new URL("https://naos-ui.dev/playground/#code=%%%"))).toBeNull()
    expect(await decodeSource("bm90LWRlZmxhdGU")).toBeNull()
  })
})

describe("playground drafts", () => {
  it("keeps a draft per example and drops it when the code matches the original", () => {
    const storage = memoryStorage()
    expect(saveDraft("counter", edited, original, storage)).toBe(true)
    expect(loadDraft("counter", storage)).toBe(edited)
    expect(loadDraft("feedback", storage)).toBeNull()

    saveDraft("counter", original, original, storage)
    expect(loadDraft("counter", storage)).toBeNull()
    expect(storage.items.size).toBe(0)
  })

  it("survives storage that throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("SecurityError")
      },
      setItem: () => {
        throw new Error("QuotaExceededError")
      },
      removeItem: () => {
        throw new Error("SecurityError")
      },
    }
    expect(saveDraft("counter", edited, original, broken)).toBe(false)
    expect(saveDraft("counter", edited, original, null)).toBe(false)
    expect(loadDraft("counter", broken)).toBeNull()
  })
})
