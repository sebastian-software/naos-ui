import { toggleGroup } from "@ui-sdk/core/toggle"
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
  createNaosToggleGroupHostController,
  parseNaosToggleGroupValue,
  serializeNaosToggleGroupValue,
  toggleGroupFormValue,
  type NaosToggleGroupHostController,
} from "./internal/ui-sdk/toggle-group.js"
import { primitiveId } from "./internal/ui-sdk/id.js"
import css from "./toggle-group.wc.css?inline"

export type NaosToggleGroupProps = {
  disabled?: boolean
  label?: string
  multiple?: boolean
  name?: string
  orientation?: "horizontal" | "vertical"
  value?: string
}

export const options = {
  reflect: ["disabled", "name"],
  styles: [css],
} satisfies ComponentOptions

export function NaosToggleGroup({
  disabled = false,
  label = "Options",
  multiple = false,
  name = "",
  orientation = "horizontal",
  value = "",
}: NaosToggleGroupProps = {}) {
  const selected = state(parseNaosToggleGroupValue(value).slice(0, multiple ? undefined : 1))
  const toggleGroupHost = state<NaosToggleGroupHostController | null>(null)
  const toggleGroupService = state<ReturnType<typeof toggleGroup> | null>(null)
  const toggleGroupApi = computed(() => toggleGroupService()?.api)
  const changed = event<{ value: string[] }>("naos-change")
  const form = formControl({
    value: () =>
      toggleGroupFormValue({
        multiple,
        name,
        value: selected(),
      }),
    reset: () => {
      const nextValue = parseNaosToggleGroupValue(value).slice(0, multiple ? undefined : 1)
      selected.set(nextValue)
      toggleGroupApi()?.setValue(nextValue)
    },
    disabled,
  })
  void form
  void name

  onConnected(() => {
    toggleGroupService.set(
      toggleGroup({
        id: primitiveId("toggle-group"),
        multiple,
        orientation,
        defaultValue: selected(),
      }),
    )
    toggleGroupHost.set(createNaosToggleGroupHostController({ host: host().element }))
  })
  onDisconnected(() => {
    toggleGroupHost()?.destroy()
    toggleGroupHost.set(null)
    toggleGroupService()?.destroy()
    toggleGroupService.set(null)
  })
  effect(() => {
    const service = toggleGroupService()
    const collection = toggleGroupHost()
    void selected()
    if (service == null || collection == null) return
    service.setOptions({
      id: service.id,
      multiple,
      orientation,
      onValueChange(nextValue) {
        selected.set(nextValue)
        changed.emit({ value: nextValue })
      },
    })
    const api = service.api
    if (!multiple && selected().length > 1) api.setValue(selected().slice(0, 1))
    collection.update({
      api,
      disabled,
      multiple,
      orientation,
    })
  })

  return (
    <section
      role={multiple ? "group" : "radiogroup"}
      aria-label={label}
      part="root"
      aria-disabled={disabled || undefined}
      data-state={serializeNaosToggleGroupValue(selected()) || "none"}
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
