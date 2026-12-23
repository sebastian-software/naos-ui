import "@naos-ui/primitives/dialog"
import "./app-counter.wc.tsx"

// app-counter.wc.tsx.d.ts, written by naos({ dts: true }), types the element
// and its `change` event.
document.querySelector("app-counter")?.addEventListener("change", (event) => {
  document.body.dataset.lastChange = String(event.detail)
})
