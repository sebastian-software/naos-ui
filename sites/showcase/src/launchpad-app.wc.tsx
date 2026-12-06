import { computed, effect, For, host, Show, state, type ComponentOptions } from "@naos-ui/core"
import "@naos-ui/primitives/checkbox"
import "@naos-ui/primitives/date-picker"
import "@naos-ui/primitives/editable"
import "@naos-ui/primitives/number-input"
import "@naos-ui/primitives/pin-input"
import "@naos-ui/primitives/progress"
import "@naos-ui/primitives/radio"
import "@naos-ui/primitives/radio-group"
import "@naos-ui/primitives/rating-group"
import "@naos-ui/primitives/segmented-control"
import "@naos-ui/primitives/segmented-item"
import "@naos-ui/primitives/select"
import "@naos-ui/primitives/select-item"
import "@naos-ui/primitives/slider"
import "@naos-ui/primitives/switch"
import "@naos-ui/primitives/tags-input"
import type { NaosDatePickerElement } from "@naos-ui/primitives/date-picker"
import type { NaosEditableElement } from "@naos-ui/primitives/editable"
import type { NaosNumberInputElement } from "@naos-ui/primitives/number-input"
import type { NaosPinInputElement } from "@naos-ui/primitives/pin-input"
import type { NaosProgressElement } from "@naos-ui/primitives/progress"
import type { NaosRadioGroupElement } from "@naos-ui/primitives/radio-group"
import type { NaosRatingGroupElement } from "@naos-ui/primitives/rating-group"
import type { NaosSegmentedControlElement } from "@naos-ui/primitives/segmented-control"
import type { NaosSelectElement } from "@naos-ui/primitives/select"
import type { NaosSliderElement } from "@naos-ui/primitives/slider"
import type { NaosTagsInputElement } from "@naos-ui/primitives/tags-input"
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
    const editable = root.querySelector<NaosEditableElement>("naos-editable")
    if (editable) editable.label = "Release name"

    const seg = root.querySelector<NaosSegmentedControlElement>("naos-segmented-control")
    if (seg) seg.label = "Release channel"

    const datePicker = root.querySelector<NaosDatePickerElement>("naos-date-picker")
    if (datePicker) datePicker.label = "Target ship date"

    const tags = root.querySelector<NaosTagsInputElement>("naos-tags-input")
    if (tags) tags.label = "Rollout regions"

    const slider = root.querySelector<NaosSliderElement>("naos-slider")
    if (slider) slider.label = "Canary traffic percentage"

    const num = root.querySelector<NaosNumberInputElement>("naos-number-input")
    if (num) num.label = "Max concurrent regions"

    const select = root.querySelector<NaosSelectElement>("naos-select")
    if (select) select.label = "Rollback policy"

    const rating = root.querySelector<NaosRatingGroupElement>("naos-rating-group")
    if (rating) {
      rating.label = "Release confidence"
      rating.count = 5
    }

    const radioGroup = root.querySelector<NaosRadioGroupElement>("naos-radio-group")
    if (radioGroup) {
      radioGroup.label = "Deployment strategy"
      radioGroup.orientation = "horizontal"
    }

    const pin = root.querySelector<NaosPinInputElement>("naos-pin-input")
    if (pin) {
      pin.label = "Approval PIN"
      pin.count = 4
    }

    const progress = root.querySelector<NaosProgressElement>("naos-progress")
    if (progress) progress.label = "Release readiness"

    const form = root.querySelector<HTMLFormElement>("[data-launchpad-form]")
    if (!form) return
    const sync = () => {
      window.setTimeout(() => {
        entries.set(readFormEntries(root))
      }, 0)
    }

    form.addEventListener("naos-change", sync)
    form.addEventListener("input", sync)
    form.addEventListener("change", sync)
    form.addEventListener("reset", sync)
    sync()
    const settleTimer = window.setTimeout(() => {
      entries.set(readFormEntries(root))
    }, 60)

    return () => {
      window.clearTimeout(settleTimer)
      form.removeEventListener("naos-change", sync)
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
            12 Form-Associated Custom Elements inside one native &lt;form&gt; — live FormData,
            &lt;fieldset disabled&gt;, native reset, and Shadow DOM CSS tokens.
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
            submitBanner.set('Native <button type="reset"> restored all ElementInternals controls.')
            const root = host().root
            window.setTimeout(() => entries.set(readFormEntries(root)), 0)
          }}
        >
          <fieldset class="lp-fieldset" disabled={locked()}>
            <section class="lp-section">
              <h2 class="lp-section-title">1. Release identity</h2>
              <div class="field-grid">
                <div class="field-item">
                  <span class="field-label">Release name (naos-editable)</span>
                  <naos-editable name="releaseName" value="v2.4.0-canary" required></naos-editable>
                </div>

                <div class="field-item">
                  <span class="field-label">Release channel (naos-segmented-control)</span>
                  <naos-segmented-control name="channel" value="canary">
                    <naos-segmented-item value="canary">Canary</naos-segmented-item>
                    <naos-segmented-item value="beta">Beta</naos-segmented-item>
                    <naos-segmented-item value="stable">Stable</naos-segmented-item>
                  </naos-segmented-control>
                </div>

                <div class="field-item">
                  <span class="field-label">Target ship date (naos-date-picker)</span>
                  <naos-date-picker name="shipDate" value="2026-12-18"></naos-date-picker>
                </div>

                <div class="field-item">
                  <span class="field-label">Rollout regions (naos-tags-input)</span>
                  <naos-tags-input
                    name="regions"
                    value="eu-central,us-east"
                    placeholder="Add region..."
                  ></naos-tags-input>
                </div>
              </div>
            </section>

            <section class="lp-section">
              <h2 class="lp-section-title">2. Rollout &amp; safety policy</h2>
              <div class="field-grid">
                <div class="field-item">
                  <span class="field-label">Canary traffic % (naos-slider)</span>
                  <naos-slider
                    name="canaryTraffic"
                    min={5}
                    max={100}
                    step={5}
                    value={25}
                  ></naos-slider>
                </div>

                <div class="field-item">
                  <span class="field-label">Max concurrent regions (naos-number-input)</span>
                  <naos-number-input
                    name="maxConcurrency"
                    min={1}
                    max={12}
                    step={1}
                    value="4"
                  ></naos-number-input>
                </div>

                <div class="field-item">
                  <span class="field-label">Rollback policy (naos-select)</span>
                  <naos-select name="rollbackPolicy" value="error-budget">
                    <naos-select-item value="error-budget">
                      Auto on error budget breach
                    </naos-select-item>
                    <naos-select-item value="latency-p95">
                      Auto on P95 latency &gt; 250ms
                    </naos-select-item>
                    <naos-select-item value="manual">Manual on-call approval</naos-select-item>
                  </naos-select>
                </div>

                <div class="field-item">
                  <span class="field-label">Confidence score (naos-rating-group)</span>
                  <naos-rating-group name="confidence" value={4}></naos-rating-group>
                </div>

                <div class="field-item field-item--full">
                  <span class="field-label">Deployment strategy (naos-radio-group)</span>
                  <naos-radio-group name="strategy" value="blue-green">
                    <naos-radio value="rolling">Rolling</naos-radio>
                    <naos-radio value="blue-green">Blue-Green</naos-radio>
                    <naos-radio value="immutable">Immutable</naos-radio>
                  </naos-radio-group>
                </div>
              </div>
            </section>

            <section class="lp-section">
              <h2 class="lp-section-title">3. Sign-off &amp; verification</h2>
              <div class="field-grid">
                <div class="field-item">
                  <span class="field-label">Approval PIN (naos-pin-input)</span>
                  <naos-pin-input name="approvalPin" value="4821"></naos-pin-input>
                </div>

                <div class="field-item">
                  <span class="field-label">Safety guards (naos-switch &amp; naos-checkbox)</span>
                  <div class="check-row">
                    <naos-switch name="autoRollback" checked>
                      Auto-rollback enabled
                    </naos-switch>
                    <naos-checkbox name="qaSignoff" checked required>
                      QA sign-off verified
                    </naos-checkbox>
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
            <span class="entry-count">Zero form libraries · ElementInternals</span>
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
            <naos-progress value={readiness()} max={100}></naos-progress>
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
