import {
  computed,
  effect,
  event,
  For,
  host,
  Show,
  state,
  type ComponentOptions,
  type VirtualRange,
} from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import "@naos-ui/primitives/dialog"
import type { NaosDialogElement } from "@naos-ui/primitives/dialog"
import {
  computeRelayStats,
  EMPTY_ISSUES,
  filterRelayIssues,
  formatIssuePriority,
  formatIssueStatus,
  formatRelayRange,
  relayIssuesResource,
  runCreateIssue,
  runCycleStatus,
  runPromotePinned,
  type IssuePriority,
  type IssueStatus,
  type RelayIssue,
} from "./relay-store.ts"
import { getXraySnapshot, setXraySimulateError, subscribeXray } from "./xray-store.ts"
import css from "./relay-board.wc.css?inline"

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function RelayBoard() {
  const issues = state<readonly RelayIssue[]>(EMPTY_ISSUES)
  const query = state("")
  const statusFilter = state<"all" | IssueStatus>("all")
  const priorityFilter = state<"all" | IssuePriority>("all")
  const simulateError = state(getXraySnapshot().simulateError)
  const rollbackMessage = state("")
  const dialogOpen = state(false)
  const newTitle = state("")
  const newPriority = state<IssuePriority>("high")
  const newTeam = state("Runtime")
  const range = state<VirtualRange>({ start: 0, end: 18, count: 0 })

  const openIssue = event<{ id: string }>("naos-relay-open-issue")

  effect(() =>
    bindResource(relayIssuesResource, ({ data }) => {
      issues.set(data ?? EMPTY_ISSUES)
    }),
  )

  effect(() =>
    subscribeXray((snap) => {
      simulateError.set(snap.simulateError)
    }),
  )

  effect(() => {
    const dialog = host().root.querySelector<NaosDialogElement>("[data-new-issue-dialog]")
    if (!dialog) return
    dialog.title = "File new engineering issue"
    dialog.description = "Prepends optimistically to the 10,000-issue cache via @naos-ui/data."
    dialog.open = dialogOpen()
  })

  const pinnedIssues = computed(() =>
    issues()
      .filter((item) => item.pinned)
      .slice(0, 4),
  )

  const filteredIssues = computed(() =>
    filterRelayIssues(issues(), query(), statusFilter(), priorityFilter()),
  )

  const stats = computed(() => computeRelayStats(issues()))

  const rangeSummary = computed(() => formatRelayRange(range(), filteredIssues().length))

  return (
    <div class="relay-root" data-relay-board>
      <section class="relay-hero">
        <div class="relay-title-group">
          <h1 class="relay-title">Relay Issue Workspace</h1>
          <p class="relay-subtitle">
            Client-side router loaders &amp; actions, optimistic cache mutations with rollback, FLIP
            reordering, and a 10,000-row virtual backlog.
          </p>
        </div>

        <div class="relay-hero-right">
          <div class="relay-kpi-strip" aria-label="Issue counts">
            <span class="relay-kpi">
              <span class="relay-kpi-val" data-stat-total>
                {stats().total.toLocaleString("en-US")}
              </span>
              <span class="relay-kpi-lbl">Total</span>
            </span>
            <span class="relay-kpi">
              <span class="relay-kpi-val">{stats().open.toLocaleString("en-US")}</span>
              <span class="relay-kpi-lbl">Open</span>
            </span>
            <span class="relay-kpi">
              <span class="relay-kpi-val">{stats().inProgress.toLocaleString("en-US")}</span>
              <span class="relay-kpi-lbl">Active</span>
            </span>
            <span class="relay-kpi">
              <span class="relay-kpi-val">{stats().done.toLocaleString("en-US")}</span>
              <span class="relay-kpi-lbl">Done</span>
            </span>
          </div>

          <button
            type="button"
            class="btn btn--danger"
            data-relay-error-toggle
            aria-pressed={simulateError()}
            onClick={() => setXraySimulateError(!simulateError())}
          >
            {simulateError() ? "Rollback test: On" : "Simulate write error"}
          </button>

          <button
            type="button"
            class="btn btn--primary"
            data-relay-new-btn
            onClick={() => dialogOpen.set(true)}
          >
            New issue
          </button>
        </div>
      </section>

      <Show when={rollbackMessage() !== ""}>
        <div class="relay-alert" role="alert" data-relay-rollback-alert>
          <span>{rollbackMessage()}</span>
          <button type="button" class="relay-alert-dismiss" onClick={() => rollbackMessage.set("")}>
            Dismiss
          </button>
        </div>
      </Show>

      <section class="relay-panel" aria-label="Pinned sprint focus">
        <header class="panel-head">
          <h2 class="panel-title">Sprint focus queue</h2>
          <span class="panel-caption">
            Keyed &lt;For motion=&quot;flip&quot;&gt; · click Prioritize to animate via moveBefore()
          </span>
        </header>
        <div class="pinned-grid" data-pinned-grid>
          <For each={pinnedIssues()} motion="flip">
            {(issue) => (
              <article key={issue.id} class="pinned-card" data-pinned-id={issue.id}>
                <div class="pinned-top">
                  <span class="issue-id">{issue.id}</span>
                  <span class="priority-badge" data-priority={issue.priority}>
                    {formatIssuePriority(issue.priority)}
                  </span>
                </div>
                <button
                  type="button"
                  class="pinned-title"
                  onClick={() => openIssue.emit({ id: issue.id })}
                >
                  {issue.title}
                </button>
                <div class="pinned-actions">
                  <button
                    type="button"
                    class="status-pill"
                    data-status={issue.status}
                    data-pinned-status={issue.id}
                    onClick={() => void runCycleStatus(issue, (msg) => rollbackMessage.set(msg))}
                  >
                    {formatIssueStatus(issue.status)}
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    data-promote-id={issue.id}
                    onClick={() =>
                      void runPromotePinned(issue.id, (msg) => rollbackMessage.set(msg))
                    }
                  >
                    Prioritize
                  </button>
                </div>
              </article>
            )}
          </For>
        </div>
      </section>

      <section class="relay-panel" aria-label="Issue backlog">
        <header class="panel-head">
          <h2 class="panel-title">Engineering backlog</h2>
          <span class="panel-caption" data-relay-range>
            {rangeSummary()}
          </span>
        </header>

        <div class="filter-toolbar">
          <input
            type="search"
            class="search-input"
            data-relay-search
            placeholder="Filter 10,000 issues by ID, title, owner, or team..."
            value={query()}
            onInput={(e: Event) => query.set((e.target as HTMLInputElement).value)}
          />

          <div class="seg-group" role="group" aria-label="Status filter">
            <button
              type="button"
              class="seg-btn"
              data-status-filter="all"
              aria-pressed={statusFilter() === "all"}
              onClick={() => statusFilter.set("all")}
            >
              All
            </button>
            <button
              type="button"
              class="seg-btn"
              data-status-filter="open"
              aria-pressed={statusFilter() === "open"}
              onClick={() => statusFilter.set("open")}
            >
              Open
            </button>
            <button
              type="button"
              class="seg-btn"
              data-status-filter="in-progress"
              aria-pressed={statusFilter() === "in-progress"}
              onClick={() => statusFilter.set("in-progress")}
            >
              In progress
            </button>
            <button
              type="button"
              class="seg-btn"
              data-status-filter="done"
              aria-pressed={statusFilter() === "done"}
              onClick={() => statusFilter.set("done")}
            >
              Done
            </button>
          </div>

          <select
            class="priority-select"
            aria-label="Priority filter"
            data-priority-filter
            value={priorityFilter()}
            onChange={(e: Event) =>
              priorityFilter.set((e.target as HTMLSelectElement).value as "all" | IssuePriority)
            }
          >
            <option value="all">All priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>

        <div class="backlog-header" role="row">
          <span>ID</span>
          <span>Issue</span>
          <span>Status</span>
          <span>Priority</span>
          <span class="col-owner">Owner</span>
          <span class="col-time">Updated</span>
        </div>

        <Show
          when={filteredIssues().length > 0}
          fallback={<div class="empty-state">No issues match the current filter.</div>}
        >
          <div class="backlog-viewport" data-relay-scroller role="list">
            <For
              each={filteredIssues()}
              virtual={{
                size: 52,
                scroller: "self",
                overscan: 6,
                onRangeChange: (nextRange) => range.set(nextRange),
              }}
            >
              {(issue) => (
                <div
                  key={issue.id}
                  class="backlog-row"
                  data-relay-row
                  data-issue-id={issue.id}
                  role="listitem"
                >
                  <span class="issue-id">{issue.id}</span>
                  <button
                    type="button"
                    class="row-title-btn"
                    data-open-issue={issue.id}
                    onClick={() => openIssue.emit({ id: issue.id })}
                  >
                    {issue.title}
                  </button>
                  <button
                    type="button"
                    class="status-pill"
                    data-status={issue.status}
                    data-row-status={issue.id}
                    aria-label={`Cycle status for ${issue.id} (currently ${formatIssueStatus(issue.status)})`}
                    onClick={() => void runCycleStatus(issue, (msg) => rollbackMessage.set(msg))}
                  >
                    {formatIssueStatus(issue.status)}
                  </button>
                  <span class="priority-badge" data-priority={issue.priority}>
                    {formatIssuePriority(issue.priority)}
                  </span>
                  <span class="row-owner">{issue.owner}</span>
                  <span class="row-time">{issue.updatedAt}</span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </section>

      <naos-dialog
        data-new-issue-dialog
        onNaosOpenChange={(e: Event) => {
          const detail = (e as CustomEvent<{ open: boolean }>).detail
          dialogOpen.set(detail.open)
        }}
      >
        <form
          class="dialog-form"
          data-new-issue-form
          onSubmit={(submitEvent: Event) => {
            submitEvent.preventDefault()
            const title = newTitle().trim()
            if (!title) return
            dialogOpen.set(false)
            newTitle.set("")
            void runCreateIssue(title, newPriority(), newTeam(), (msg) => rollbackMessage.set(msg))
          }}
        >
          <label class="dialog-field">
            <span class="dialog-label">Title</span>
            <input
              type="text"
              name="title"
              class="dialog-input"
              required
              placeholder="e.g. Preserve selection across virtualized table sorts"
              value={newTitle()}
              onInput={(e: Event) => newTitle.set((e.target as HTMLInputElement).value)}
            />
          </label>
          <label class="dialog-field">
            <span class="dialog-label">Priority</span>
            <select
              name="priority"
              class="dialog-select"
              value={newPriority()}
              onChange={(e: Event) =>
                newPriority.set((e.target as HTMLSelectElement).value as IssuePriority)
              }
            >
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <label class="dialog-field">
            <span class="dialog-label">Team</span>
            <select
              name="team"
              class="dialog-select"
              value={newTeam()}
              onChange={(e: Event) => newTeam.set((e.target as HTMLSelectElement).value)}
            >
              <option value="Runtime">Runtime</option>
              <option value="Compiler">Compiler</option>
              <option value="Primitives">Primitives</option>
              <option value="Router">Router</option>
              <option value="Virtual">Virtual</option>
            </select>
          </label>
          <div class="dialog-footer">
            <button type="button" class="btn" onClick={() => dialogOpen.set(false)}>
              Cancel
            </button>
            <button type="submit" class="btn btn--primary" data-create-issue-submit>
              Create issue
            </button>
          </div>
        </form>
      </naos-dialog>
    </div>
  )
}
