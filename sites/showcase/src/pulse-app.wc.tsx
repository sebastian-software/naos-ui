import {
  computed,
  effect,
  For,
  host,
  state,
  type ComponentOptions,
  type VirtualRange,
} from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import {
  buildUserChatMessage,
  createOlderChatBatch,
  filterPulseLogs,
  formatLogRange,
  generateLogBurst,
  getInitialChatMessages,
  getInitialPulseLogs,
  INITIAL_TELEMETRY,
  isPulseStreamPaused,
  pulseTelemetryResource,
  scrollLogViewport,
  setPulseStreamPaused,
  type LogSeverity,
  type PulseChatMessage,
  type PulseLogEntry,
  type PulseTelemetry,
} from "./pulse-data.ts"
import css from "./pulse-app.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function PulseApp() {
  const telemetry = state<PulseTelemetry>(INITIAL_TELEMETRY)
  const paused = state(isPulseStreamPaused())
  const logs = state<readonly PulseLogEntry[]>(getInitialPulseLogs())
  const severityFilter = state<"all" | LogSeverity>("all")
  const logRange = state<VirtualRange>({ start: 0, end: 18, count: 100_000 })
  const messages = state<readonly PulseChatMessage[]>(getInitialChatMessages())
  const historyBatch = state(0)
  const draft = state("")

  effect(() =>
    bindResource(pulseTelemetryResource, ({ data }) => {
      if (data) {
        telemetry.set(data)
      }
    }),
  )

  const filteredLogs = computed(() => filterPulseLogs(logs(), severityFilter()))
  const logSummary = computed(() => formatLogRange(logRange(), filteredLogs().length))

  return (
    <div class="pulse-root" data-pulse-app>
      <section class="pulse-hero">
        <div>
          <h1 class="pulse-title">Pulse Live Operations Console</h1>
          <p class="pulse-subtitle">
            Streaming telemetry via subscriptionResource(), a 100,000-row virtual log console, and a
            bottom-anchored incident chat feed with prepend history.
          </p>
        </div>

        <div class="pulse-controls">
          <button
            type="button"
            class="btn"
            data-pulse-stream-toggle
            aria-pressed={paused()}
            onClick={() => {
              const next = !paused()
              setPulseStreamPaused(next)
              paused.set(next)
            }}
          >
            <span class="live-dot" data-paused={String(paused())} aria-hidden="true"></span>
            <span>{paused() ? "Resume stream" : "Pause stream"}</span>
          </button>
          <button
            type="button"
            class="btn btn--primary"
            data-pulse-burst-btn
            onClick={() => {
              const burst = generateLogBurst(250)
              logs.update((prev) => [...prev, ...burst])
            }}
          >
            +250 log burst
          </button>
        </div>
      </section>

      <section class="kpi-grid" aria-label="Live telemetry metrics">
        <div class="kpi-card">
          <span class="kpi-label">Events / sec</span>
          <span class="kpi-value" data-kpi-eps>
            {telemetry().eventsPerSec.toLocaleString("en-US")}
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Edge P95 latency</span>
          <span class="kpi-value" data-kpi-latency>
            {`${telemetry().p95LatencyMs} ms`}
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Error rate</span>
          <span class="kpi-value" data-kpi-errors>
            {telemetry().errorRatePct}
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Buffered logs</span>
          <span class="kpi-value" data-kpi-total-logs>
            {logs().length.toLocaleString("en-US")}
          </span>
        </div>
      </section>

      <div class="pulse-split">
        <section class="panel" aria-label="100k log stream">
          <header class="panel-head">
            <h2 class="panel-title">Production log stream</h2>
            <span class="panel-meta" data-log-range>
              {logSummary()}
            </span>
          </header>

          <div class="log-toolbar">
            <div class="seg-group" role="group" aria-label="Log severity filter">
              <button
                type="button"
                class="seg-btn"
                data-log-sev="all"
                aria-pressed={severityFilter() === "all"}
                onClick={() => severityFilter.set("all")}
              >
                All
              </button>
              <button
                type="button"
                class="seg-btn"
                data-log-sev="info"
                aria-pressed={severityFilter() === "info"}
                onClick={() => severityFilter.set("info")}
              >
                Info
              </button>
              <button
                type="button"
                class="seg-btn"
                data-log-sev="warn"
                aria-pressed={severityFilter() === "warn"}
                onClick={() => severityFilter.set("warn")}
              >
                Warn
              </button>
              <button
                type="button"
                class="seg-btn"
                data-log-sev="error"
                aria-pressed={severityFilter() === "error"}
                onClick={() => severityFilter.set("error")}
              >
                Error
              </button>
            </div>

            <div class="jump-group">
              <button
                type="button"
                class="mini-btn"
                data-jump-top
                onClick={() => scrollLogViewport(host().root, "top")}
              >
                Jump top
              </button>
              <button
                type="button"
                class="mini-btn"
                data-jump-latest
                onClick={() => scrollLogViewport(host().root, "bottom")}
              >
                Jump latest
              </button>
            </div>
          </div>

          <div class="log-viewport" data-log-scroller role="list">
            <For
              each={filteredLogs()}
              virtual={{
                size: 34,
                scroller: "self",
                overscan: 8,
                onRangeChange: (nextRange) => logRange.set(nextRange),
              }}
            >
              {(entry) => (
                <div key={entry.id} class="log-row" data-log-row role="listitem">
                  <span class="log-time">{entry.timestamp}</span>
                  <span class="log-sev" data-sev={entry.severity}>
                    {entry.severity}
                  </span>
                  <span class="log-svc">{entry.service}</span>
                  <span class="log-msg">{entry.message}</span>
                </div>
              )}
            </For>
          </div>
        </section>

        <section class="panel" aria-label="Incident room chat">
          <header class="panel-head">
            <h2 class="panel-title">Incident room ({messages().length})</h2>
            <button
              type="button"
              class="mini-btn"
              data-load-older-chat
              onClick={() => {
                const nextBatch = historyBatch() + 1
                historyBatch.set(nextBatch)
                const older = createOlderChatBatch(nextBatch, 20)
                messages.update((prev) => [...older, ...prev])
              }}
            >
              Load 20 older
            </button>
          </header>

          <div class="chat-viewport" data-chat-scroller role="list">
            <For
              each={messages()}
              virtual={{
                estimate: 78,
                anchor: "end",
                scroller: "self",
                overscan: 6,
              }}
            >
              {(msg) => (
                <article key={msg.id} class="chat-msg" data-chat-msg role="listitem">
                  <div class="chat-msg-head">
                    <div>
                      <span class="chat-author">{msg.author}</span>
                      <span class="chat-role">{msg.role}</span>
                    </div>
                    <span class="chat-time">{msg.time}</span>
                  </div>
                  <p class="chat-body">{msg.body}</p>
                </article>
              )}
            </For>
          </div>

          <form
            class="chat-composer"
            data-chat-form
            onSubmit={(submitEvent: Event) => {
              submitEvent.preventDefault()
              const text = draft().trim()
              if (!text) return
              messages.update((prev) => [...prev, buildUserChatMessage(text)])
              draft.set("")
            }}
          >
            <input
              type="text"
              class="chat-input"
              data-chat-input
              placeholder="Post an incident update..."
              value={draft()}
              onInput={(e: Event) => draft.set((e.target as HTMLInputElement).value)}
            />
            <button type="submit" class="btn btn--primary" data-chat-send>
              Send
            </button>
          </form>
        </section>
      </div>
    </div>
  )
}
