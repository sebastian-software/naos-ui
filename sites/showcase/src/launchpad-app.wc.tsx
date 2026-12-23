import { computed, effect, For, host, Show, state, type ComponentOptions } from "@naos-ui/core"
import { ConfidenceRating } from "./confidence-rating.wc.tsx"
import {
  computeReadiness,
  readFormEntries,
  THEME_TOKENS,
  type FormEntry,
  type ThemeKey,
} from "./launchpad-helpers.ts"
import css from "./launchpad-app.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function LaunchpadApp() {
  const theme = state<ThemeKey>("slate")
  const locked = state(false)
  const entries = state<readonly FormEntry[]>([])
  const submitBanner = state("")

  effect(() => {
    const root = host().root
    const form = root.querySelector<HTMLFormElement>("[data-launchpad-form]")
    if (!form) return
    const sync = () => {
      window.setTimeout(() => {
        entries.set(readFormEntries(root))
      }, 0)
    }

    form.addEventListener("input", sync)
    form.addEventListener("change", sync)
    form.addEventListener("reset", sync)
    sync()
    const settleTimer = window.setTimeout(() => {
      entries.set(readFormEntries(root))
    }, 60)

    return () => {
      window.clearTimeout(settleTimer)
      form.removeEventListener("input", sync)
      form.removeEventListener("change", sync)
      form.removeEventListener("reset", sync)
    }
  })

  const readiness = computed(() => computeReadiness(entries()))

  return (
    <div class="launchpad-surface" data-launchpad-app data-theme={theme()}>
      <section class="lp-hero">
        <div>
          <h1 class="lp-title">Launchpad Release Configurator</h1>
          <p class="lp-subtitle">
            Native controls and one form-associated Custom Element inside a single &lt;form&gt; —
            live FormData, &lt;fieldset disabled&gt;, native reset, and Shadow DOM CSS tokens.
          </p>
        </div>

        <div class="lp-toolbar">
          <div class="theme-pills" role="group" aria-label="Shadow DOM theme preset">
            <button
              type="button"
              class="theme-pill"
              data-theme-preset="slate"
              aria-pressed={theme() === "slate"}
              onClick={() => theme.set("slate")}
            >
              Kerameikos
            </button>
            <button
              type="button"
              class="theme-pill"
              data-theme-preset="midnight"
              aria-pressed={theme() === "midnight"}
              onClick={() => theme.set("midnight")}
            >
              Midnight
            </button>
            <button
              type="button"
              class="theme-pill"
              data-theme-preset="indigo"
              aria-pressed={theme() === "indigo"}
              onClick={() => theme.set("indigo")}
            >
              Indigo
            </button>
            <button
              type="button"
              class="theme-pill"
              data-theme-preset="warm"
              aria-pressed={theme() === "warm"}
              onClick={() => theme.set("warm")}
            >
              Warm Paper
            </button>
          </div>

          <button
            type="button"
            class="lock-btn"
            data-lock-fieldset
            aria-pressed={locked()}
            onClick={() => {
              locked.set(!locked())
              const root = host().root
              window.setTimeout(() => entries.set(readFormEntries(root)), 0)
            }}
          >
            {locked() ? "Unlock fieldset" : "Lock fieldset (disabled)"}
          </button>
        </div>
      </section>

      <div class="lp-grid">
        <form
          class="lp-card"
          data-launchpad-form
          onSubmit={(submitEvent: Event) => {
            submitEvent.preventDefault()
            const form = submitEvent.currentTarget as HTMLFormElement
            const nextEntries = readFormEntries(host().root)
            entries.set(nextEntries)
            const fd = new FormData(form)
            const name = String(fd.get("releaseName") || "Untitled release")
            const channel = String(fd.get("channel") || "canary")
            submitBanner.set(
              `Staged "${name}" on ${channel} channel (${nextEntries.length} native FormData entries validated)`,
            )
          }}
          onReset={() => {
            submitBanner.set('Native <button type="reset"> restored every control to its default.')
            const root = host().root
            window.setTimeout(() => entries.set(readFormEntries(root)), 0)
          }}
        >
          <fieldset class="lp-fieldset" disabled={locked()}>
            <section class="lp-section">
              <h2 class="lp-section-title">1. Release identity</h2>
              <div class="field-grid">
                <label class="field-item">
                  <span class="field-label">Release name</span>
                  <input class="control" name="releaseName" value="v2.4.0-canary" required />
                </label>

                <div class="field-item" role="radiogroup" aria-labelledby="channel-label">
                  <span class="field-label" id="channel-label">
                    Release channel
                  </span>
                  <div class="segments">
                    <label class="segment">
                      <input type="radio" name="channel" value="canary" checked />
                      Canary
                    </label>
                    <label class="segment">
                      <input type="radio" name="channel" value="beta" />
                      Beta
                    </label>
                    <label class="segment">
                      <input type="radio" name="channel" value="stable" />
                      Stable
                    </label>
                  </div>
                </div>

                <label class="field-item">
                  <span class="field-label">Target ship date</span>
                  <input class="control" type="date" name="shipDate" value="2026-12-18" />
                </label>

                <label class="field-item">
                  <span class="field-label">Rollout regions</span>
                  <input class="control" name="regions" value="eu-central, us-east" />
                </label>
              </div>
            </section>

            <section class="lp-section">
              <h2 class="lp-section-title">2. Rollout &amp; safety policy</h2>
              <div class="field-grid">
                <label class="field-item">
                  <span class="field-label">Canary traffic (%)</span>
                  <input
                    class="range"
                    type="range"
                    name="canaryTraffic"
                    min="5"
                    max="100"
                    step="5"
                    value="25"
                  />
                </label>

                <label class="field-item">
                  <span class="field-label">Max concurrent regions</span>
                  <input
                    class="control"
                    type="number"
                    name="maxConcurrency"
                    min="1"
                    max="12"
                    step="1"
                    value="4"
                  />
                </label>

                <label class="field-item">
                  <span class="field-label">Rollback policy</span>
                  <select class="control" name="rollbackPolicy">
                    <option value="error-budget">Auto on error budget breach</option>
                    <option value="latency-p95">Auto on P95 latency &gt; 250ms</option>
                    <option value="manual">Manual on-call approval</option>
                  </select>
                </label>

                <div class="field-item">
                  <span class="field-label">Confidence score (custom element)</span>
                  <ConfidenceRating name="confidence" label="Confidence score" />
                </div>

                <div
                  class="field-item field-item--full"
                  role="radiogroup"
                  aria-labelledby="strategy-label"
                >
                  <span class="field-label" id="strategy-label">
                    Deployment strategy
                  </span>
                  <div class="check-row">
                    <label class="check">
                      <input type="radio" name="strategy" value="rolling" />
                      Rolling
                    </label>
                    <label class="check">
                      <input type="radio" name="strategy" value="blue-green" checked />
                      Blue-Green
                    </label>
                    <label class="check">
                      <input type="radio" name="strategy" value="immutable" />
                      Immutable
                    </label>
                  </div>
                </div>
              </div>
            </section>

            <section class="lp-section">
              <h2 class="lp-section-title">3. Sign-off &amp; verification</h2>
              <div class="field-grid">
                <label class="field-item">
                  <span class="field-label">Approval PIN</span>
                  <input
                    class="control"
                    name="approvalPin"
                    value="4821"
                    inputmode="numeric"
                    pattern="[0-9]{4}"
                    maxlength={4}
                    autocomplete="off"
                    title="Four digits"
                  />
                </label>

                <div class="field-item" role="group" aria-labelledby="guards-label">
                  <span class="field-label" id="guards-label">
                    Safety guards
                  </span>
                  <div class="check-row">
                    <label class="check">
                      <input type="checkbox" name="autoRollback" checked />
                      Auto-rollback enabled
                    </label>
                    <label class="check">
                      <input type="checkbox" name="qaSignoff" checked required />
                      QA sign-off verified
                    </label>
                  </div>
                </div>
              </div>
            </section>
          </fieldset>

          <div class="form-actions">
            <div class="form-actions-left">
              <button
                type="submit"
                class="btn btn--primary"
                data-launchpad-submit
                disabled={locked()}
              >
                Stage release
              </button>
              <button type="reset" class="btn" data-launchpad-reset>
                Reset native form
              </button>
            </div>
            <span class="entry-count">Zero form libraries · formControl()</span>
          </div>
        </form>

        <aside class="lp-card inspector-card" aria-label="Live FormData inspector">
          <div class="inspector-head">
            <h2 class="inspector-title">Live new FormData(form)</h2>
            <span class="entry-count" data-formdata-count>
              {`${entries().length} entries`}
            </span>
          </div>

          <Show when={submitBanner() !== ""}>
            <div class="submit-banner" role="status" data-launchpad-banner>
              {submitBanner()}
            </div>
          </Show>

          <div class="readiness-block">
            <div class="readiness-row">
              <span>Release readiness</span>
              <span>{`${readiness()}%`}</span>
            </div>
            <progress
              class="readiness-bar"
              aria-label="Release readiness"
              max={100}
              value={readiness()}
            />
          </div>

          <table class="formdata-table" data-formdata-table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <For each={entries()}>
                {(entry) => (
                  <tr key={entry.key} data-formdata-row={entry.key}>
                    <td class="formdata-key">{entry.key}</td>
                    <td class="formdata-val">{entry.value || "(empty)"}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>

          <div>
            <div class="readiness-row" style="margin-bottom: 0.35rem;">
              <span>Active Shadow DOM tokens</span>
              <span>{theme()}</span>
            </div>
            <pre class="token-box" data-active-tokens>
              {THEME_TOKENS[theme()]}
            </pre>
          </div>
        </aside>
      </div>
    </div>
  )
}
