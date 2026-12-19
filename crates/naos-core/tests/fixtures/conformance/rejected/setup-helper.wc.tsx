import { state } from "@naos-ui/core"

export function Helper({ step = 1 }) {
  const count = state(0)
  const increment = () => count.update((value) => value + step)
  return <button onClick={increment}>{count()}</button>
}
