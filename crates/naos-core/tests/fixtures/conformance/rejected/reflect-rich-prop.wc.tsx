import type { ComponentOptions } from "@naos-ui/core"

export const options = {
  reflect: ["items"],
} satisfies ComponentOptions

export function BadRichReflect({ items = [] }: { items?: readonly string[] } = {}) {
  return <span>{items.length}</span>
}
