import { segmentedControl } from "@ui-sdk/core/segmented-control"
import {
  computed,
  effect,
  event,
  formControl,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import {
  createNaosSegmentedHostController,
  type NaosSegmentedHostController,
} from "./internal/ui-sdk/segmented-control.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { primitiveId } from "./internal/ui-sdk/id.js"
import css from "./segmented-control.wc.css?inline"

export type NaosSegmentedControlProps = {
  disabled?: boolean
  label?: string
  name?: string
  orientation?: "horizontal" | "vertical"
  value?: string
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

export function NaosSegmentedControl({
  disabled = false,
  label = "Options",
  name = "",
  orientation = "horizontal",
  value = "",
}: NaosSegmentedControlProps = {}) {
  const selected = state(value)
  const segmentedHost = state<NaosSegmentedHostController | null>(null)
  const segmentedService = state<ReturnType<typeof segmentedControl> | null>(null)
  const segmentedApi = computed(() => segmentedService()?.api)
  const changed = event<{ value: string }>("naos-change")
  // Set while `.value` is written, so a script write reports no change event,
  // as on a native control. Form reset and user input still do.
  const scripted = state(false)
  const form = formControl({
    value: () => selected() || null,
    reset: () => {
      selected.set(value)
      segmentedApi()?.setValue(value || null)
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    // `.value` follows the selected segment and applies later writes (#301).
    installLiveProperty(host().element, "value", {
      get: () => selected(),
      set(next) {
        const nextValue = next == null ? "" : String(next)
        if (nextValue === selected()) {
          // A listener may write the value it was just told about, then submit.
          host().flushSync()
          return
        }
        selected.set(nextValue)
        scripted.set(true)
        try {
          segmentedApi()?.setValue(nextValue || null)
        } finally {
          scripted.set(false)
        }
        // Update the submitted value and validity now, like a native control.
        host().flushSync()
      },
    })
    segmentedService.set(
      segmentedControl({
        id: primitiveId("segmented-control"),
        onValueChange(nextValue) {
          selected.set(nextValue ?? "")
          if (!scripted()) changed.emit({ value: nextValue ?? "" })
        },
        orientation,
        defaultValue: selected(),
      }),
    )
    segmentedHost.set(createNaosSegmentedHostController({ host: host().element }))
  })
  onDisconnected(() => {
    segmentedHost()?.destroy()
    segmentedHost.set(null)
    segmentedService()?.destroy()
    segmentedService.set(null)
  })
  effect(() => {
    const api = segmentedApi()
    const collection = segmentedHost()
    void selected()
    if (api == null || collection == null) return
    collection.update({
      api,
      disabled,
      orientation,
    })
  })

  return (
    <section
      role="radiogroup"
      aria-label={label}
      part="root"
      aria-disabled={disabled || undefined}
      data-state={selected() || "none"}
      data-disabled={disabled || undefined}
      data-orientation={orientation}
    >
      <span part="label">{label}</span>
      <div part="items">
        <slot />
      </div>
    </section>
  )
}
