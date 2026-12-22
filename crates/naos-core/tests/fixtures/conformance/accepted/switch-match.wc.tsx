import { Match, Switch, state } from "@naos-ui/core"

export function SwitchMatchStatus({ initial = "idle" }: { initial?: string } = {}) {
  const status = state(initial)

  return (
    <section part="root">
      <button
        type="button"
        onClick={() => status.set(status() === "ready" ? "error" : "ready")}
      >
        Toggle
      </button>
      <Switch>
        <Match when={status() === "ready"}>
          <span part="ready">Ready</span>
        </Match>
        <Match when={status() === "error"}>
          <span part="error">Failed</span>
        </Match>
        <Match>
          <span part="fallback">Idle</span>
        </Match>
      </Switch>
    </section>
  )
}
