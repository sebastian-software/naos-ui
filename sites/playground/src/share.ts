// Share links and per-example drafts for the playground editor.
//
// Edited code travels in the URL hash as `#code=<base64url(deflate-raw(utf8))>`
// so a copied link reproduces exactly what the sender sees; the hash never
// reaches the server. Drafts persist per example in localStorage, so a reload
// or a trip to another example keeps the edits.

const CODE_PARAM = "code"
const DRAFT_KEY_PREFIX = "naos-playground:draft:"

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/")
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function pipeBytes(
  bytes: Uint8Array<ArrayBuffer>,
  transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(transform)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function encodeSource(source: string): Promise<string> {
  const compressed = await pipeBytes(
    new TextEncoder().encode(source),
    new CompressionStream("deflate-raw"),
  )
  return toBase64Url(compressed)
}

/** Returns null when the payload is not a valid encoded source. */
export async function decodeSource(encoded: string): Promise<string | null> {
  try {
    const bytes = await pipeBytes(fromBase64Url(encoded), new DecompressionStream("deflate-raw"))
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Reads shared code from a URL hash, or null when it carries none. */
export async function readSharedSource(url: URL): Promise<string | null> {
  const encoded = new URLSearchParams(url.hash.slice(1)).get(CODE_PARAM)
  return encoded ? decodeSource(encoded) : null
}

/** Builds the link for an example; edited code goes into the hash. */
export async function buildShareUrl(
  current: URL,
  exampleId: string,
  source: string,
  exampleSource: string,
): Promise<URL> {
  const url = new URL(current.href)
  url.searchParams.set("example", exampleId)
  url.hash = source === exampleSource ? "" : `${CODE_PARAM}=${await encodeSource(source)}`
  return url
}

export function withoutSharedSource(current: URL): URL {
  const url = new URL(current.href)
  url.hash = ""
  return url
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

function defaultStorage(): DraftStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // Storage access throws in some privacy modes and sandboxed frames.
    return null
  }
}

export function loadDraft(exampleId: string, storage = defaultStorage()): string | null {
  try {
    return storage?.getItem(DRAFT_KEY_PREFIX + exampleId) ?? null
  } catch {
    return null
  }
}

/**
 * Saves edited code for an example, or clears the draft when it matches the
 * original. Returns false when storage is unavailable or full.
 */
export function saveDraft(
  exampleId: string,
  source: string,
  exampleSource: string,
  storage = defaultStorage(),
): boolean {
  if (!storage) return false
  try {
    if (source === exampleSource) storage.removeItem(DRAFT_KEY_PREFIX + exampleId)
    else storage.setItem(DRAFT_KEY_PREFIX + exampleId, source)
    return true
  } catch {
    // Quota exceeded or storage blocked: the edits stay in the editor only.
    return false
  }
}
