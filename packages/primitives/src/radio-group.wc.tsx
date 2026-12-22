import { radioGroup } from "@ui-sdk/core/radio"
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
import { createNaosRadioGroupContextController } from "./internal/ui-sdk/radio-group.js"
import type { NaosRadioGroupContextController } from "./internal/ui-sdk/radio-group.js"
import { installLiveProperty } from "./internal/behavior/live-property.js"
import { primitiveId } from "./internal/ui-sdk/id.js"
import css from "./radio-group.wc.css?inline"

export type NaosRadioGroupProps = {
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

export function NaosRadioGroup({
  disabled = false,
  label = "Options",
  name = "",
  orientation = "vertical",
  value = "",
}: NaosRadioGroupProps = {}) {
  const selected = state(value)
  const radioContext = state<NaosRadioGroupContextController | null>(null)
  const radioService = state<ReturnType<typeof radioGroup> | null>(null)
  const radioApi = computed(() => radioService()?.api)
  const changed = event<{ value: string }>("naos-change")
  // Set while `.value` is written, so a script write reports no change event,
  // as on a native control. Form reset and user input still do.
  const scripted = state(false)
  const form = formControl({
    value: () => selected() || null,
    reset: () => {
      selected.set(value)
      if (value) radioApi()?.setValue(value)
      else radioApi()?.setValue(null)
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    // `.value` follows the checked radio and applies later writes (#301).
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
          radioApi()?.setValue(nextValue || null)
        } finally {
          scripted.set(false)
        }
        // Update the submitted value and validity now, like a native control.
        host().flushSync()
      },
    })
    radioService.set(
      radioGroup({
        id: primitiveId("radio-group"),
        name,
        onValueChange(nextValue) {
          selected.set(nextValue ?? "")
          if (!scripted()) changed.emit({ value: nextValue ?? "" })
        },
        defaultValue: selected(),
      }),
    )
    radioContext.set(
      createNaosRadioGroupContextController({
        host: host().element,
        onRequestUpdate: () => host().update(),
      }),
    )
  })
  onDisconnected(() => {
    radioContext()?.destroy()
    radioContext.set(null)
    radioService()?.destroy()
    radioService.set(null)
  })
  effect(() => {
    const api = radioApi()
    const context = radioContext()
    if (api == null || context == null) return
    void selected()
    context.update({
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
