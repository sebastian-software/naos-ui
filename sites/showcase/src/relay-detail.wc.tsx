import { effect, event, For, Show, state, type ComponentOptions } from "@naos-ui/core"
import { bindResource } from "@naos-ui/data"
import {
  findRelayIssueSync,
  getRelayIssueResource,
  runDetailComment,
  runDetailStatusUpdate,
  type IssueStatus,
  type RelayIssue,
} from "./relay-store.ts"
import css from "./relay-detail.wc.css?inline"

export type RelayDetailProps = {
  issueId?: string
  actionNotice?: string
}

export const options = {
  styles: [css],
} satisfies ComponentOptions

export function RelayDetail({ issueId = "", actionNotice = "" }: RelayDetailProps = {}) {
  const issue = state<RelayIssue | undefined>(findRelayIssueSync(issueId))
  const commentDraft = state("")
  const notice = state(actionNotice)
  const errorText = state("")
  const missing = state(false)

  const back = event("naos-relay-back")

  effect(() => {
    if (!issueId) return
    const resource = getRelayIssueResource(issueId)
    return bindResource(resource, ({ data, status }) => {
      if (data) {
        issue.set(data)
      }
      missing.set(status === "error" && !data)
    })
  })

  return (
    <div class="detail-root" data-relay-detail data-issue-id={issueId}>
      <div class="detail-topbar">
        <button
          type="button"
          class="back-btn"
          data-relay-back-btn
          onClick={() => back.emit(undefined)}
        >
          ← Back to backlog
        </button>
        <span class="route-badge">{`/relay/issues/${issueId}`}</span>
      </div>

      <Show
        when={Boolean(issue())}
        fallback={
          <Show when={missing()} fallback={<div class="detail-card">Loading issue {issueId}…</div>}>
            <div class="detail-card" data-detail-missing role="alert">
              Issue {issueId} was not found. Issues you create only exist in this browser tab.
            </div>
          </Show>
        }
      >
        <div class="detail-grid">
          <article class="detail-card">
            <header class="detail-header">
              <span class="detail-id">{issue()?.id}</span>
              <h1 class="detail-title">{issue()?.title}</h1>
            </header>

            <p class="detail-summary">{issue()?.summary}</p>

            <Show when={notice() !== ""}>
              <div class="action-notice" data-detail-notice>
                {notice()}
              </div>
            </Show>

            <Show when={errorText() !== ""}>
              <div class="error-notice" role="alert">
                {errorText()}
              </div>
            </Show>

            <h2 class="comments-heading">
              Activity ({(issue()?.comments.length ?? 0).toLocaleString("en-US")})
            </h2>

            <Show
              when={(issue()?.comments.length ?? 0) > 0}
              fallback={
                <p class="detail-summary">No activity logged yet. Add the first update below.</p>
              }
            >
              <ul class="comment-list" data-comment-list>
                <For each={issue()?.comments ?? []}>
                  {(comment) => (
                    <li key={comment.id} class="comment-item" data-comment-item>
                      <div class="comment-meta">
                        <span class="comment-author">{comment.author}</span>
                        <span>{comment.timestamp}</span>
                      </div>
                      <p class="comment-body">{comment.body}</p>
                    </li>
                  )}
                </For>
              </ul>
            </Show>

            <form
              class="comment-form"
              data-comment-form
              onSubmit={(submitEvent: Event) => {
                submitEvent.preventDefault()
                void runDetailComment(
                  issue(),
                  commentDraft(),
                  (updated) => {
                    issue.set(updated)
                    commentDraft.set("")
                    notice.set("Comment recorded via issue resource mutation")
                  },
                  (msg) => errorText.set(msg),
                )
              }}
            >
              <textarea
                name="body"
                class="comment-textarea"
                data-comment-input
                placeholder="Write a status update or technical note..."
                value={commentDraft()}
                onInput={(e: Event) => commentDraft.set((e.target as HTMLTextAreaElement).value)}
              />
              <div class="comment-form-footer">
                <span class="comment-hint">Syncs directly into shared @naos-ui/data cache</span>
                <button type="submit" class="submit-btn" data-comment-submit>
                  Post update
                </button>
              </div>
            </form>
          </article>

          <aside class="detail-card" aria-label="Issue metadata">
            <dl class="meta-list">
              <div class="meta-row">
                <dt class="meta-key">Status</dt>
                <dd class="meta-val">
                  <select
                    class="status-select"
                    aria-label="Issue status"
                    data-detail-status
                    value={issue()?.status ?? "open"}
                    onChange={(changeEvent: Event) => {
                      const select = changeEvent.target as HTMLSelectElement
                      const nextStatus = select.value as IssueStatus
                      void runDetailStatusUpdate(
                        issue(),
                        nextStatus,
                        (updated, msg) => {
                          issue.set(updated)
                          notice.set(msg)
                        },
                        (msg) => {
                          errorText.set(msg)
                          // A rejected change leaves issue() as it was, so the
                          // value binding does not run again: put the select
                          // back on the saved status by hand.
                          if (msg) select.value = issue()?.status ?? "open"
                        },
                      )
                    }}
                  >
                    <option value="open">Open</option>
                    <option value="in-progress">In progress</option>
                    <option value="done">Done</option>
                  </select>
                </dd>
              </div>
              <div class="meta-row">
                <dt class="meta-key">Priority</dt>
                <dd class="meta-val">{issue()?.priority}</dd>
              </div>
              <div class="meta-row">
                <dt class="meta-key">Owner</dt>
                <dd class="meta-val">{issue()?.owner}</dd>
              </div>
              <div class="meta-row">
                <dt class="meta-key">Team</dt>
                <dd class="meta-val">{issue()?.team}</dd>
              </div>
              <div class="meta-row">
                <dt class="meta-key">Updated</dt>
                <dd class="meta-val">{issue()?.updatedAt}</dd>
              </div>
            </dl>
          </aside>
        </div>
      </Show>
    </div>
  )
}
