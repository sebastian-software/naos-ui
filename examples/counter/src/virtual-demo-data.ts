export type VirtualScrollAlign = "start" | "center" | "end" | "auto"

export type VirtualHandle = {
  measure: () => void
  persist: (key: unknown) => void
  range: () => { readonly start: number; readonly end: number; readonly count: number }
  scrollToIndex: (
    index: number,
    options?: { align?: VirtualScrollAlign; behavior?: ScrollBehavior },
  ) => void
  shiftNext: () => void
  unpersist: (key: unknown) => void
}

const VIRTUAL_SYMBOL = Symbol.for("naos.virtual")

export function readVirtualHandle(hostElement: Element | null): VirtualHandle | undefined {
  if (!hostElement) return undefined
  return (hostElement as unknown as Record<symbol, VirtualHandle | undefined>)[VIRTUAL_SYMBOL]
}

export type VirtualRowCategory = "core" | "runtime" | "alert"

export type VirtualRow = {
  category: VirtualRowCategory
  id: number
  latency: string
  title: string
}

export type VirtualRowFilter = "all" | VirtualRowCategory

export const VIRTUAL_ROW_COUNT = 100_000

const ROW_TOPICS = [
  "Hydrate shadow root",
  "Flush structural window",
  "Commit keyed patch",
  "Dispatch native CustomEvent",
  "Measure variable row",
  "Reconcile route loader",
] as const

const ROW_CATEGORIES: readonly VirtualRowCategory[] = ["core", "runtime", "alert"]

let cachedRows: readonly VirtualRow[] | null = null

export function getAllVirtualRows(): readonly VirtualRow[] {
  if (cachedRows) return cachedRows
  const rows: VirtualRow[] = Array.from({ length: VIRTUAL_ROW_COUNT }, (_, index) => {
    const category = ROW_CATEGORIES[index % 10 === 0 ? 2 : index % 2] ?? "core"
    const topic = ROW_TOPICS[index % ROW_TOPICS.length] ?? "Flush structural window"
    const latencyMs = ((index * 17) % 94) / 10 + 0.4
    return {
      category,
      id: index,
      latency: `${latencyMs.toFixed(1)} ms`,
      title: `${topic} · span ${index + 1}`,
    }
  })
  cachedRows = rows
  return rows
}

export function filterVirtualRows(filter: VirtualRowFilter): readonly VirtualRow[] {
  const all = getAllVirtualRows()
  if (filter === "all") return all
  return all.filter((row) => row.category === filter)
}

export type ChatTone = "user" | "agent" | "system"

export type ChatMessage = {
  author: string
  body: string
  id: number
  time: string
  tone: ChatTone
}

const CHAT_BODIES = [
  "Short ping.",
  "Window updated cleanly without rebuilding sibling reactive bindings.",
  "Measured rows grow and shrink naturally with wrapped copy. Once real heights are observed, the Fenwick tree replaces estimates with measured offsets and compensates scrollTop above the viewport anchor.",
  "Checked Safari and Firefox scroll anchoring: keeping overflow-anchor disabled on the virtual container avoids double-compensation when prepending older history.",
  "Stream chunk committed.",
] as const

const CHAT_AUTHORS: ReadonlyArray<{ author: string; tone: ChatTone }> = [
  { author: "Compiler", tone: "agent" },
  { author: "You", tone: "user" },
  { author: "Runtime", tone: "system" },
]

function buildMessage(id: number): ChatMessage {
  const index = Math.abs(id)
  const speaker = CHAT_AUTHORS[index % CHAT_AUTHORS.length] ?? { author: "Runtime", tone: "system" }
  const body = CHAT_BODIES[index % CHAT_BODIES.length] ?? CHAT_BODIES[0]
  const minutes = String(10 + (index % 50)).padStart(2, "0")
  const hours = String(9 + (Math.floor(index / 50) % 12)).padStart(2, "0")
  return {
    author: speaker.author,
    body: `#${id} — ${body}`,
    id,
    time: `${hours}:${minutes}`,
    tone: speaker.tone,
  }
}

export function createInitialChatMessages(count = 28): ChatMessage[] {
  return Array.from({ length: count }, (_, idx) => buildMessage(100 + idx))
}

export function prependOlderChatMessages(
  current: readonly ChatMessage[],
  batchSize = 12,
): ChatMessage[] {
  const oldestId = current[0]?.id ?? 100
  const older = Array.from({ length: batchSize }, (_, idx) =>
    buildMessage(oldestId - batchSize + idx),
  )
  return [...older, ...current]
}

export function appendChatReply(current: readonly ChatMessage[]): ChatMessage[] {
  const newestId = current[current.length - 1]?.id ?? 100
  return [...current, buildMessage(newestId + 1)]
}
