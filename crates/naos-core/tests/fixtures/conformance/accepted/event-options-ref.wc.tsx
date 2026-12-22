import { on, state } from "@naos-ui/core"

export function EventOptionsRef() {
  let inputEl: HTMLInputElement | null = null
  const clicks = state(0)
  const scrolls = state(0)

  return (
    <div
      part="root"
      onScroll={on(
        () => {
          scrolls.update((value) => value + 1)
        },
        { passive: true },
      )}
    >
      <input ref={inputEl} part="input" type="text" />
      <button
        type="button"
        ref={(element) => {
          element.dataset.attached = "true"
        }}
        onClick={on(
          (_event, signal) => {
            if (!signal.aborted) {
              clicks.update((value) => value + 1)
              inputEl?.focus()
            }
          },
          { once: true },
        )}
      >
        {clicks()} / {scrolls()}
      </button>
    </div>
  )
}
