import {
  effect,
  event,
  host,
  onConnected,
  onDisconnected,
  state,
  type ComponentOptions,
} from "@naos-ui/core"
import {
  createNaosAccordionController,
  createNaosAccordionHostController,
  parseNaosAccordionValue,
  type NaosAccordionController,
  type NaosAccordionHostController,
} from "./internal/behavior/accordion.js"
import { primitiveId } from "./internal/ui-sdk/id.js"
import css from "./accordion.wc.css?inline"

export type NaosAccordionProps = {
  collapsible?: boolean
  disabled?: boolean
  label?: string
  multiple?: boolean
  orientation?: "horizontal" | "vertical"
  value?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function NaosAccordion({
  collapsible = true,
  disabled = false,
  label = "Sections",
  multiple = false,
  orientation = "vertical",
  value = "",
}: NaosAccordionProps = {}) {
  const selected = state(parseNaosAccordionValue(value))
  const controller = state<NaosAccordionController | null>(null)
  const itemsHost = state<NaosAccordionHostController | null>(null)
  const changed = event<{ value: string[] }>("naos-change")
  const instanceId = state(primitiveId("accordion"))

  onConnected(() => {
    controller.set(
      createNaosAccordionController({
        id: instanceId(),
        collapsible,
        defaultValue: selected(),
        disabled,
        multiple,
        onValueChange(nextValue) {
          selected.set(nextValue)
          changed.emit({ value: nextValue })
        },
      }),
    )
    itemsHost.set(
      createNaosAccordionHostController({
        host: host().element,
        idPrefix: instanceId(),
      }),
    )
  })
  onDisconnected(() => {
    itemsHost()?.destroy()
    itemsHost.set(null)
    controller()?.destroy()
    controller.set(null)
  })
  effect(() => {
    const instance = controller()
    const collection = itemsHost()
    void selected()
    if (instance == null || collection == null) return
    collection.update({
      api: instance.api,
      disabled,
    })
  })

  return (
    <section
      id="accordion:naos-accordion"
      data-scope="accordion"
      data-part="root"
      part="root"
      aria-disabled={disabled || undefined}
      data-disabled={disabled || undefined}
      data-orientation={orientation}
      data-state={selected().join(" ") || "none"}
    >
      <span part="label">{label}</span>
      <div part="items">
        <slot />
      </div>
    </section>
  )
}
