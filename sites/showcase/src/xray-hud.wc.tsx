import { host, onConnected, Show, state, type ComponentOptions } from "@naos-ui/core"
import {
  getXraySnapshot,
  measureShowcaseDom,
  setXrayLatency,
  setXraySimulateError,
  subscribeXray,
  type XraySnapshot,
} from "./xray-store.ts"
import css from "./xray-hud.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function XrayHud() {
  const snapshot = state<XraySnapshot>(getXraySnapshot())

  // Once per connection: `subscribeXray()` is an imported helper, so as an
  // effect it would resubscribe and restart the interval on every pass (#441).
  onConnected(() => {
    const unsubscribe = subscribeXray((next) => {
      snapshot.set(next)
    })
    const timer = window.setInterval(() => {
      if (getXraySnapshot().open) {
        measureShowcaseDom()
      }
    }, 650)

    host().signal.addEventListener("abort", () => {
      unsubscribe()
      window.clearInterval(timer)
    })
  })

  return (
    <Show when={snapshot().open}>
      <aside class="xray-bar" aria-label="Naos X-Ray live diagnostics" data-xray-panel>
        <div class="xray-inner">
          <div class="xray-metrics">
            <span class="xray-metric">
              <span class="xray-label">Route</span>
              <span class="xray-value xray-value--accent" data-xray-route>
                {snapshot().route}
              </span>
            </span>
            <span class="xray-metric">
              <span class="xray-label">Custom elements</span>
              <span class="xray-value" data-xray-ce-count>
                {snapshot().customElementCount.toLocaleString("en-US")}
              </span>
            </span>
            <span class="xray-metric">
              <span class="xray-label">Mounted DOM nodes</span>
              <span class="xray-value" data-xray-dom-count>
                {snapshot().domNodeCount.toLocaleString("en-US")}
              </span>
            </span>
            <span class="xray-metric">
              <span class="xray-label">Runtime</span>
              <span class="xray-value">{snapshot().frameworkBytesLabel}</span>
            </span>
          </div>

          <div class="xray-controls">
            <div class="xray-control-group" role="group" aria-label="Simulated network latency">
              <span>Latency:</span>
              <button
                type="button"
                class="xray-chip"
                aria-pressed={snapshot().latencyMs === 0}
                onClick={() => setXrayLatency(0)}
              >
                0 ms
              </button>
              <button
                type="button"
                class="xray-chip"
                aria-pressed={snapshot().latencyMs === 140}
                onClick={() => setXrayLatency(140)}
              >
                140 ms
              </button>
              <button
                type="button"
                class="xray-chip"
                aria-pressed={snapshot().latencyMs === 450}
                onClick={() => setXrayLatency(450)}
              >
                450 ms
              </button>
            </div>

            <button
              type="button"
              class="xray-chip xray-chip--danger"
              data-xray-error-toggle
              aria-pressed={snapshot().simulateError}
              onClick={() => setXraySimulateError(!snapshot().simulateError)}
            >
              {snapshot().simulateError ? "Write errors: On" : "Write errors: Off"}
            </button>
          </div>
        </div>
      </aside>
    </Show>
  )
}
