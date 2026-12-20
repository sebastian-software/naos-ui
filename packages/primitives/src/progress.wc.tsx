import { computed, event, host, onConnected, state, type ComponentOptions } from "@naos-ui/core"
import { canonicalLocale, hostLocale } from "./internal/behavior/i18n.js"
import css from "./progress.wc.css?inline"

/** Text a progress bar renders, for an app in another language (#307). */
export type NaosProgressI18n = {
  /** The value text while indeterminate, after the label. Default `"in progress"`. */
  indeterminate: string
}

export type NaosProgressProps = {
  i18n?: Partial<NaosProgressI18n>
  indeterminate?: boolean
  label?: string
  locale?: string
  max?: number
  min?: number
  orientation?: "horizontal" | "vertical"
  value?: number
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosProgress({
  i18n,
  indeterminate = false,
  label = "Progress",
  locale = "",
  max = 100,
  min = 0,
  orientation = "horizontal",
  value = 0,
}: NaosProgressProps = {}) {
  const changed = event<{ value: number | null }>("naos-change")
  void changed
  // An empty `locale` follows the page's `lang` once connected (#307).
  const pageLocale = state("")
  onConnected(() => pageLocale.set(hostLocale(host().element)))

  const current = computed(() =>
    indeterminate ? null : Math.min(Math.max(Number.isFinite(value) ? value : min, min), max),
  )
  const percent = computed(() =>
    max === min ? 0 : (((current() ?? min) - min) / (max - min)) * 100,
  )
  const percentText = computed(() =>
    new Intl.NumberFormat(canonicalLocale(locale) || pageLocale() || "en-US", {
      style: "percent",
    }).format(percent() / 100),
  )
  const valueText = computed(
    () => `${label}: ${indeterminate ? (i18n?.indeterminate ?? "in progress") : percentText()}`,
  )
  const status = computed(() =>
    indeterminate ? "indeterminate" : current() === max ? "complete" : "loading",
  )

  // The label names the progressbar and `aria-valuetext` carries the value, so
  // neither changes the name nor becomes a live region on every tick (#347).
  return (
    <section
      id="progress-naos-progress"
      part="root"
      data-scope="progress"
      data-part="root"
      data-state={status()}
      data-max={max}
      data-value={current() == null ? undefined : String(current())}
      data-orientation={orientation}
      style={{ "--percent": indeterminate ? undefined : percent() }}
    >
      <div
        id="progress-naos-progress-label"
        part="label"
        data-scope="progress"
        data-part="label"
        data-orientation={orientation}
      >
        {label}
      </div>
      <div
        id="progress-naos-progress-track"
        part="track"
        role="progressbar"
        aria-labelledby="progress-naos-progress-label"
        aria-valuetext={indeterminate ? undefined : percentText()}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={current() ?? undefined}
        data-scope="progress"
        data-part="track"
        data-max={max}
        data-orientation={orientation}
        data-state={status()}
      >
        <div
          part="range"
          data-scope="progress"
          data-part="range"
          data-orientation={orientation}
          data-state={status()}
          style={{
            width: indeterminate || orientation !== "horizontal" ? undefined : `${percent()}%`,
            height: indeterminate || orientation !== "vertical" ? undefined : `${percent()}%`,
          }}
        />
      </div>
      <div part="value" data-scope="progress" data-part="value-text" aria-hidden="true">
        {valueText()}
      </div>
    </section>
  )
}
