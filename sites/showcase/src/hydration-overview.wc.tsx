import { effect, state, type ComponentOptions } from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import { approveHydrationRelease, hydrationOverviewResource } from "./hydration-store.ts"
import css from "./hydration-overview.wc.css?inline"

export type HydrationOverviewProps = {
  release?: string
  status?: string
  regions?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function HydrationOverview({
  release = "Naos v1.2 Platform Rollout",
  status = "Ready for canary",
  regions = "eu-central, us-east, ap-northeast",
}: HydrationOverviewProps = {}) {
  const approvals = state(3)
  const liveStatus = state(status)
  const hydrated = state(false)

  effect(() => {
    hydrated.set(true)
    return bindResource(hydrationOverviewResource, ({ data }) => {
      if (data) {
        approvals.set(data.approvals)
        liveStatus.set(data.status)
      }
    })
  })

  return (
    <section class="card" part="card" data-hydration-overview>
      <header class="header">
        <div>
          <span class="kicker">Chunk 1 · Prerendered via Declarative Shadow DOM</span>
          <h2 class="title" data-overview-title>
            {release}
          </h2>
          <p class="subtitle">
            This Shadow DOM, its scoped styles, and initial metrics were parsed straight from HTML
            at 0 ms before JavaScript loaded.
          </p>
        </div>
        <span class="status-badge" data-overview-status>
          {liveStatus()}
        </span>
      </header>

      <div class="stats">
        <div class="stat">
          <span class="stat-label">Release approvals</span>
          <span class="stat-value" data-overview-approvals>
            {approvals()}
          </span>
        </div>
        <div class="stat">
          <span class="stat-label">Target regions</span>
          <span class="stat-value">{regions}</span>
        </div>
        <div class="stat">
          <span class="stat-label">Element hydration</span>
          <span class="stat-value" data-overview-hydrated>
            {hydrated() ? "Live & reactive" : "Static DSD HTML"}
          </span>
        </div>
      </div>

      <div class="slot-note">
        <slot>Projected light-DOM slot content renders immediately before JS upgrade.</slot>
      </div>

      <div class="actions">
        <div class="action-group">
          <button
            type="button"
            class="btn"
            data-approve-btn
            onClick={() => approveHydrationRelease()}
          >
            Record sign-off (+1)
          </button>
          <span class="hint">
            Writes to the shared NaosResourceCache — stays synced across route navigations.
          </span>
        </div>
      </div>
    </section>
  )
}
