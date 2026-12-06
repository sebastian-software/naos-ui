import { subscriptionResource } from "@naos-ui/data"

export type LogSeverity = "info" | "warn" | "error"

export type PulseLogEntry = {
  readonly id: number
  readonly timestamp: string
  readonly severity: LogSeverity
  readonly service: string
  readonly message: string
}

export type PulseChatMessage = {
  readonly id: string
  readonly author: string
  readonly role: string
  readonly time: string
  readonly body: string
}

export type PulseTelemetry = {
  readonly eventsPerSec: number
  readonly p95LatencyMs: number
  readonly errorRatePct: string
  readonly tick: number
}

const SERVICES = ["edge-gw", "router-cdn", "auth-token", "billing-api", "worker-pool"] as const
const INFO_MSGS = [
  "HTTP 200 GET /v2/workspaces — cache HIT (4.2ms)",
  "Shadow DOM hydration checkpoint completed in 1.8ms",
  "Worker pool drained 48 queued jobs across eu-central",
  "TLS session ticket rotated cleanly on edge-eu-04",
  "Snapshot dehydrate completed (14 resource keys)",
] as const
const WARN_MSGS = [
  "Upstream retry #1 on billing-api after 180ms soft deadline",
  "Connection pool saturation reached 78% in us-east-1",
  "Prefetch cache evicted 12 stale entries over 30s TTL",
] as const
const ERROR_MSGS = [
  "503 Service Unavailable from replica db-ro-03 — automatic failover triggered",
  "Webhook delivery timed out after 3000ms for tenant acme-prod",
] as const

const INITIAL_LOG_COUNT = 100_000

let cachedLogs: readonly PulseLogEntry[] | null = null
let nextLogId = INITIAL_LOG_COUNT + 1

function formatClock(totalSeconds: number): string {
  const sec = ((totalSeconds % 60) + 60) % 60
  const min = Math.floor((totalSeconds / 60) % 60)
  const hr = Math.floor((totalSeconds / 3600) % 24)
  return `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
}

export function createLogEntry(id: number, clockSec: number): PulseLogEntry {
  const mod = id % 23
  const severity: LogSeverity = mod === 0 ? "error" : mod % 5 === 0 ? "warn" : "info"
  const service = SERVICES[id % SERVICES.length] ?? "edge-gw"
  const message =
    severity === "error"
      ? ERROR_MSGS[id % ERROR_MSGS.length]!
      : severity === "warn"
        ? WARN_MSGS[id % WARN_MSGS.length]!
        : INFO_MSGS[id % INFO_MSGS.length]!

  return {
    id,
    timestamp: formatClock(clockSec),
    severity,
    service,
    message,
  }
}

export function getInitialPulseLogs(): readonly PulseLogEntry[] {
  if (cachedLogs) return cachedLogs
  const list: PulseLogEntry[] = []
  const baseSec = 14 * 3600
  for (let i = 0; i < INITIAL_LOG_COUNT; i += 1) {
    list.push(createLogEntry(i + 1, baseSec + Math.floor(i / 4)))
  }
  cachedLogs = list
  return list
}

export function generateLogBurst(count: number): PulseLogEntry[] {
  const out: PulseLogEntry[] = []
  const now = new Date()
  const baseSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
  for (let i = 0; i < count; i += 1) {
    out.push(createLogEntry(nextLogId++, baseSec))
  }
  return out
}

export const INITIAL_TELEMETRY: PulseTelemetry = {
  eventsPerSec: 1840,
  p95LatencyMs: 38,
  errorRatePct: "0.14%",
  tick: 0,
}

let streamPaused = false

export function setPulseStreamPaused(paused: boolean): void {
  streamPaused = paused
}

export function isPulseStreamPaused(): boolean {
  return streamPaused
}

export const pulseTelemetryResource = subscriptionResource<PulseTelemetry, string>(
  "pulse-telemetry",
  (_key, { next }) => {
    let tick = 0
    const timer = window.setInterval(() => {
      if (streamPaused) return
      tick += 1
      const wave = Math.sin(tick * 0.7)
      const eventsPerSec = Math.round(1820 + wave * 240 + (tick % 5) * 31)
      const p95LatencyMs = Math.round(36 + Math.abs(wave) * 14 + (tick % 3) * 2)
      const errorRate = (0.11 + Math.abs(Math.cos(tick * 0.45)) * 0.12).toFixed(2)
      next(null, {
        eventsPerSec,
        p95LatencyMs,
        errorRatePct: `${errorRate}%`,
        tick,
      })
    }, 950)

    return () => {
      window.clearInterval(timer)
    }
  },
  { initialData: INITIAL_TELEMETRY },
)

const CHAT_AUTHORS = [
  ["Sora Takahashi", "Incident Commander"],
  ["Lukas Weber", "Edge SRE"],
  ["Mara Vance", "Runtime Lead"],
  ["Devon Park", "Database Ops"],
] as const

const INITIAL_MESSAGES: readonly PulseChatMessage[] = [
  {
    id: "msg-101",
    author: "Sora Takahashi",
    role: "Incident Commander",
    time: "14:02",
    body: "Opened channel for elevated 503 alerts on db-ro-03 in eu-central. Failover engaged automatically.",
  },
  {
    id: "msg-102",
    author: "Lukas Weber",
    role: "Edge SRE",
    time: "14:04",
    body: "Confirmed edge-gw p95 recovered from 118ms back down to 39ms after read replica promotion. No dropped client writes.",
  },
  {
    id: "msg-103",
    author: "Devon Park",
    role: "Database Ops",
    time: "14:06",
    body: "Inspecting WAL replay lag on standby replica. Snapshot hydration caches shielded 94% of read traffic during the 11-second cutover window.",
  },
  {
    id: "msg-104",
    author: "Mara Vance",
    role: "Runtime Lead",
    time: "14:08",
    body: "Streaming 100k log rows locally in Pulse to cross-check tenant webhook retries. Keeping the channel open until error rate stays under 0.2% for 15 minutes.",
  },
]

export function getInitialChatMessages(): readonly PulseChatMessage[] {
  return INITIAL_MESSAGES
}

export function createOlderChatBatch(batchNumber: number, count = 20): PulseChatMessage[] {
  const items: PulseChatMessage[] = []
  for (let i = 0; i < count; i += 1) {
    const seq = batchNumber * count + i + 1
    const [author, role] = CHAT_AUTHORS[seq % CHAT_AUTHORS.length]!
    const minute = Math.max(0, 59 - ((batchNumber * 7 + i) % 58))
    items.push({
      id: `msg-hist-${batchNumber}-${i}`,
      author,
      role,
      time: `13:${String(minute).padStart(2, "0")}`,
      body:
        i % 3 === 0
          ? `Historical check #${seq}: verified regional health probe latency across eu-central and us-east before deployment window opened.`
          : `Historical note #${seq}: baseline telemetry nominal.`,
    })
  }
  return items
}

export function filterPulseLogs(
  all: readonly PulseLogEntry[],
  sev: "all" | LogSeverity,
): readonly PulseLogEntry[] {
  if (sev === "all") return all
  return all.filter((entry) => entry.severity === sev)
}

export function formatLogRange(
  range: { readonly start: number; readonly end: number },
  total: number,
): string {
  const first = total === 0 ? 0 : Math.min(range.start + 1, total)
  const last = Math.min(range.end, total)
  const mounted = Math.max(0, last - first + 1)
  return `Rows ${first.toLocaleString("en-US")}–${last.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} · ${mounted} mounted`
}

export function scrollLogViewport(root: ParentNode, where: "top" | "bottom"): void {
  const scroller = root.querySelector<HTMLElement>("[data-log-scroller]")
  if (!scroller) return
  scroller.scrollTop = where === "top" ? 0 : scroller.scrollHeight
}

export function buildUserChatMessage(text: string): PulseChatMessage {
  const now = new Date()
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
  return {
    id: `msg-user-${Date.now()}`,
    author: "You",
    role: "On-Call Engineer",
    time,
    body: text,
  }
}
