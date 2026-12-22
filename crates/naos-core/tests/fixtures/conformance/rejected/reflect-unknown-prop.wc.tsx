import type { ComponentOptions } from "@naos-ui/core"

export const options = {
  reflect: ["unknownProp"],
} satisfies ComponentOptions

export function BadReflect({ active = false }: { active?: boolean } = {}) {
  return <button data-active={active}>Toggle</button>
}
