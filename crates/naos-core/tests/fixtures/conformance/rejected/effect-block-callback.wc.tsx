import { effect, state } from "@naos-ui/core"

export function EffectBlockCallback() {
  const count = state(0)

  // A nested arrow must not be mistaken for the callback (#311).
  effect(function tick() {
    ;[count()].forEach((value) => console.log(value))
  })

  return <span>{count()}</span>
}
