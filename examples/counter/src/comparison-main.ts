import "./plan-comparison.wc.tsx"

import type { PlanComparisonChangeDetail } from "./plan-comparison.wc.tsx"

for (const [hostId, outputId] of [
  ["comparison-en", "comparison-en-log"],
  ["comparison-de", "comparison-de-log"],
] as const) {
  const host = document.getElementById(hostId)
  const output = document.getElementById(outputId)
  if (!host || !output) continue

  host.addEventListener("comparison-change", (event) => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as PlanComparisonChangeDetail
    output.textContent = `${detail.locale} / ${detail.selected} (#${detail.activations})`
    output.dataset.activations = String(detail.activations)
    output.dataset.locale = detail.locale
    output.dataset.selected = detail.selected
  })
}
