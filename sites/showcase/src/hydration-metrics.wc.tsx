import { computed, effect, For, state, type ComponentOptions } from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import {
  EMPTY_METRICS,
  filterRegionMetrics,
  hydrationMetricsResource,
  type HydrationRegionMetric,
} from "./hydration-store.ts"
import css from "./hydration-metrics.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function HydrationMetrics() {
  const rows = state<readonly HydrationRegionMetric[]>(EMPTY_METRICS)
  const filter = state<"all" | "healthy" | "warming">("all")

  effect(() =>
    bindResource(hydrationMetricsResource, ({ data }) => {
      rows.set(data ?? EMPTY_METRICS)
    }),
  )

  const visibleRows = computed(() => filterRegionMetrics(rows(), filter()))

  return (
    <section class="card" data-hydration-metrics>
      <header class="header">
        <div>
          <span class="kicker">Chunk 2 · Lazy-loaded on demand via import()</span>
          <h2 class="title">Edge TTFB &amp; Hydration Telemetry</h2>
          <p class="subtitle">
            This module was not part of the initial page payload. The router fetched its chunk on
            hover prefetch or navigation click.
          </p>
        </div>

        <div class="seg-group" role="group" aria-label="Filter regions by health">
          <button
            type="button"
            class="seg-btn"
            data-metrics-filter="all"
            aria-pressed={filter() === "all"}
            onClick={() => filter.set("all")}
          >
            All regions
          </button>
          <button
            type="button"
            class="seg-btn"
            data-metrics-filter="healthy"
            aria-pressed={filter() === "healthy"}
            onClick={() => filter.set("healthy")}
          >
            Healthy
          </button>
          <button
            type="button"
            class="seg-btn"
            data-metrics-filter="warming"
            aria-pressed={filter() === "warming"}
            onClick={() => filter.set("warming")}
          >
            Warming
          </button>
        </div>
      </header>

      <table class="table">
        <thead>
          <tr>
            <th>Edge region</th>
            <th>DSD TTFB</th>
            <th>Shadow upgrade</th>
            <th>Snapshot cache hit</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          <For each={visibleRows()}>
            {(row) => (
              <tr key={row.id} data-metric-row={row.id}>
                <td>{row.region}</td>
                <td>{`${row.ttfbMs} ms`}</td>
                <td>{`${row.hydrationMs} ms`}</td>
                <td>{row.cacheHitRate}</td>
                <td>
                  <span class="pill" data-status={row.status}>
                    {row.status}
                  </span>
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </section>
  )
}
