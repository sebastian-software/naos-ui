import { fetchResource, type NaosResource } from "@naos-ui/data"
import { getXraySnapshot } from "./xray-store.ts"

export type IssueStatus = "open" | "in-progress" | "done"
export type IssuePriority = "urgent" | "high" | "medium" | "low"

export type IssueComment = {
  readonly id: string
  readonly author: string
  readonly body: string
  readonly timestamp: string
}

export type RelayIssue = {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly status: IssueStatus
  readonly priority: IssuePriority
  readonly owner: string
  readonly team: string
  readonly updatedAt: string
  readonly pinned?: boolean
  readonly comments: readonly IssueComment[]
}

const TEAMS = ["Runtime", "Compiler", "Primitives", "Router", "Data", "Virtual", "Docs"] as const
const OWNERS = [
  "Mara Vance",
  "Devon Park",
  "Lukas Weber",
  "Sora Takahashi",
  "Nadia Benali",
  "Tomasz Kowalski",
] as const
const VERBS = [
  "Tighten",
  "Stabilize",
  "Eliminate",
  "Optimize",
  "Audit",
  "Preserve",
  "Streamline",
  "Harden",
] as const
const SUBJECTS = [
  "moveBefore() focus preservation during keyed FLIP reorder",
  "ElementInternals validity sync on native fieldset disabled toggle",
  "scrollbar-gutter width stability in virtualized combobox popups",
  "SSR Declarative Shadow DOM upgrade timing before first hydration",
  "optimistic rollback ordering when concurrent mutations settle",
  "route loader cancellation on rapid hover-prefetched navigation",
  "keyboard roving tabindex across nested shadow-root menus",
  "zero-allocation range calculation for 100k fixed-height lists",
  "CSS custom property token inheritance across dark/light surfaces",
  "FormData serialization for multi-value tags-input controls",
  "anchor-end scroll pinning when prepending historical chat pages",
  "aria-rowindex alignment when table headers precede virtual rows",
] as const
const PRIORITIES: readonly IssuePriority[] = ["urgent", "high", "medium", "low"]
const STATUSES: readonly IssueStatus[] = ["open", "in-progress", "done"]

const TOTAL_INITIAL_ISSUES = 10_000

function generateInitialIssues(): RelayIssue[] {
  const list: RelayIssue[] = []
  for (let index = 0; index < TOTAL_INITIAL_ISSUES; index += 1) {
    const num = TOTAL_INITIAL_ISSUES - index
    const id = `RLY-${String(num).padStart(4, "0")}`
    const team = TEAMS[index % TEAMS.length] ?? "Runtime"
    const owner = OWNERS[(index * 3) % OWNERS.length] ?? "Mara Vance"
    const priority =
      index < 4
        ? index === 0
          ? "urgent"
          : "high"
        : (PRIORITIES[(index * 7) % PRIORITIES.length] ?? "medium")
    const status =
      index === 0
        ? "in-progress"
        : index === 1
          ? "open"
          : index === 2
            ? "in-progress"
            : index === 3
              ? "open"
              : (STATUSES[(index * 5) % STATUSES.length] ?? "open")
    const verb = VERBS[index % VERBS.length] ?? "Stabilize"
    const subject = SUBJECTS[(index * 5 + Math.floor(index / 7)) % SUBJECTS.length] ?? SUBJECTS[0]!
    const title =
      index < 4
        ? [
            "Keep form focus intact during live FLIP sprint reorder",
            "Ship zero-layout-shift virtualized combobox popups",
            "Rollback optimistic issue edits cleanly on 503 responses",
            "Verify Declarative Shadow DOM hydration under slow scripts",
          ][index]!
        : `${verb} ${subject}`
    const minutesAgo = (index % 540) + 1
    const updatedAt = minutesAgo < 60 ? `${minutesAgo}m ago` : `${Math.floor(minutesAgo / 60)}h ago`

    list.push({
      id,
      title,
      summary: `Scoped to ${team}. Ensures predictable native platform behavior across Chromium, Firefox, and WebKit without framework virtual-DOM overhead.`,
      status,
      priority,
      owner,
      team,
      updatedAt,
      pinned: index < 4,
      comments:
        index < 12
          ? [
              {
                id: `c-${id}-1`,
                author: owner,
                body: "Verified behavior in Chromium & WebKit. Ready for final regression pass.",
                timestamp: updatedAt,
              },
            ]
          : [],
    })
  }
  return list
}

// The simulated backend. Write mutators patch this confirmed list, never the
// resource's current value: while another write is in flight that value holds
// its optimistic data ("saving...", an unconfirmed status), which must not be
// committed as server state.
let serverIssues: readonly RelayIssue[] = generateInitialIssues()
let nextIssueNumber = TOTAL_INITIAL_ISSUES + 1
let pendingWrites = 0
// Status writes are ordered by when they started, like a versioned backend:
// an older write that lands after a newer one for the same issue is ignored.
let statusWriteSequence = 0
const committedStatusWrite = new Map<string, number>()
// Issues whose create request is still in flight. A status change on such an
// issue waits for the create, as a client would queue it behind the create.
const pendingCreates = new Map<string, Promise<void>>()

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

export const EMPTY_ISSUES: readonly RelayIssue[] = []

export const relayIssuesResource = fetchResource<readonly RelayIssue[], string>(
  "relay-issues",
  async () => {
    await delay(Math.min(getXraySnapshot().latencyMs, 60))
    return serverIssues
  },
  { initialData: serverIssues, staleTime: Number.POSITIVE_INFINITY },
)

const detailResources = new Map<string, NaosResource<RelayIssue>>()

export function getRelayIssueResource(id: string): NaosResource<RelayIssue> {
  let resource = detailResources.get(id)
  if (!resource) {
    resource = fetchResource<RelayIssue, readonly [string, string]>(
      ["relay-issue", id],
      async ([, issueId]) => {
        await delay(Math.min(getXraySnapshot().latencyMs, 120))
        const found = serverIssues.find((item) => item.id === issueId)
        if (!found) {
          throw new Error(`Issue ${issueId} was not found.`)
        }
        return found
      },
    )
    detailResources.set(id, resource)
  }
  return resource
}

// Overlapping writes can settle out of order. A newer write that settles first
// replaces the list and drops the optimistic layer of an older one, and the
// older write's result is then ignored. Once no write is in flight, show the
// confirmed server list so every settled write is visible.
async function runRelayWrite(write: () => Promise<unknown> | undefined): Promise<void> {
  pendingWrites += 1
  try {
    await write()
  } finally {
    pendingWrites -= 1
    if (pendingWrites === 0) {
      const snapshot = relayIssuesResource.snapshot()
      if (snapshot.status !== "success" || snapshot.data !== serverIssues) {
        void relayIssuesResource.mutate?.(serverIssues, { revalidate: false })
      }
    }
  }
}

export function findRelayIssueSync(id: string): RelayIssue | undefined {
  return serverIssues.find((item) => item.id === id)
}

export function nextIssueStatus(status: IssueStatus): IssueStatus {
  if (status === "open") return "in-progress"
  if (status === "in-progress") return "done"
  return "open"
}

function applyIssuePatch(
  items: readonly RelayIssue[] | undefined,
  id: string,
  updater: (issue: RelayIssue) => RelayIssue,
): readonly RelayIssue[] {
  const source = items ?? serverIssues
  return source.map((item) => (item.id === id ? updater(item) : item))
}

export async function updateRelayIssueStatus(id: string, status: IssueStatus): Promise<RelayIssue> {
  const { latencyMs, simulateError } = getXraySnapshot()
  const sequence = (statusWriteSequence += 1)
  let updatedItem: RelayIssue | undefined

  await runRelayWrite(() =>
    relayIssuesResource.mutate?.(
      async () => {
        await pendingCreates.get(id)
        await delay(latencyMs)
        if (simulateError) {
          throw new Error(`503 Service Unavailable — rolled back status change on ${id}`)
        }
        if (!serverIssues.some((item) => item.id === id)) {
          throw new Error(`Issue ${id} not found`)
        }
        if ((committedStatusWrite.get(id) ?? 0) > sequence) {
          // A newer status change for this issue already landed.
          return serverIssues
        }
        committedStatusWrite.set(id, sequence)
        serverIssues = applyIssuePatch(serverIssues, id, (item) => {
          updatedItem = { ...item, status, updatedAt: "just now" }
          return updatedItem
        })
        const detailRes = detailResources.get(id)
        if (detailRes && updatedItem) {
          void detailRes.mutate?.(updatedItem, { revalidate: false })
        }
        return serverIssues
      },
      {
        optimisticData: (current) =>
          applyIssuePatch(current, id, (item) => ({ ...item, status, updatedAt: "saving..." })),
        rollbackOnError: true,
        revalidate: false,
      },
    ),
  )

  const finalItem = updatedItem ?? findRelayIssueSync(id)
  if (!finalItem) {
    throw new Error(`Issue ${id} not found`)
  }
  return finalItem
}

export async function promotePinnedRelayIssue(id: string): Promise<void> {
  const { latencyMs, simulateError } = getXraySnapshot()

  const reorder = (items: readonly RelayIssue[] | undefined): readonly RelayIssue[] => {
    const source = items ?? serverIssues
    const target = source.find((item) => item.id === id)
    if (!target) return source
    return [
      { ...target, pinned: true, updatedAt: "just now" },
      ...source.filter((item) => item.id !== id),
    ]
  }

  await runRelayWrite(() =>
    relayIssuesResource.mutate?.(
      async () => {
        await delay(latencyMs)
        if (simulateError) {
          throw new Error(`503 Service Unavailable — rolled back sprint priority for ${id}`)
        }
        serverIssues = reorder(serverIssues)
        return serverIssues
      },
      {
        optimisticData: (current) => reorder(current),
        rollbackOnError: true,
        revalidate: false,
      },
    ),
  )
}

export async function createRelayIssue(input: {
  title: string
  priority: IssuePriority
  owner: string
  team: string
}): Promise<RelayIssue> {
  const { latencyMs, simulateError } = getXraySnapshot()
  const newIssue: RelayIssue = {
    id: `RLY-${String(nextIssueNumber++).padStart(4, "0")}`,
    title: input.title.trim(),
    summary: `Filed from Relay Workspace for ${input.team}.`,
    status: "open",
    priority: input.priority,
    owner: input.owner,
    team: input.team,
    updatedAt: "just now",
    pinned: true,
    comments: [],
  }

  let created = () => {}
  pendingCreates.set(
    newIssue.id,
    new Promise((resolve) => {
      created = resolve
    }),
  )
  try {
    await runRelayWrite(() =>
      relayIssuesResource.mutate?.(
        async () => {
          await delay(latencyMs)
          if (simulateError) {
            throw new Error(`503 Service Unavailable — could not create ${newIssue.id}`)
          }
          serverIssues = [newIssue, ...serverIssues]
          return serverIssues
        },
        {
          optimisticData: (current) => [newIssue, ...(current ?? serverIssues)],
          rollbackOnError: true,
          revalidate: false,
        },
      ),
    )
  } finally {
    pendingCreates.delete(newIssue.id)
    created()
  }

  return newIssue
}

export async function addRelayIssueComment(
  id: string,
  author: string,
  body: string,
): Promise<RelayIssue> {
  const cleanBody = body.trim()
  if (!cleanBody) {
    throw new Error("Comment text is required.")
  }
  const { latencyMs } = getXraySnapshot()
  await delay(Math.min(latencyMs, 140))

  const comment: IssueComment = {
    id: `c-${id}-${Date.now()}`,
    author: author.trim() || "Mara Vance",
    body: cleanBody,
    timestamp: "just now",
  }

  let updatedItem: RelayIssue | undefined
  serverIssues = applyIssuePatch(serverIssues, id, (item) => {
    updatedItem = {
      ...item,
      updatedAt: "just now",
      comments: [...item.comments, comment],
    }
    return updatedItem
  })

  await runRelayWrite(() => relayIssuesResource.mutate?.(serverIssues, { revalidate: false }))
  const detailRes = detailResources.get(id)
  if (detailRes && updatedItem) {
    await detailRes.mutate?.(updatedItem, { revalidate: false })
  }

  if (!updatedItem) {
    throw new Error(`Issue ${id} was not found.`)
  }
  return updatedItem
}

export function formatIssueStatus(status: IssueStatus): string {
  if (status === "in-progress") return "In progress"
  if (status === "done") return "Done"
  return "Open"
}

export function formatIssuePriority(priority: IssuePriority): string {
  return priority.charAt(0).toUpperCase() + priority.slice(1)
}

export function filterRelayIssues(
  all: readonly RelayIssue[],
  rawQuery: string,
  st: "all" | IssueStatus,
  pr: "all" | IssuePriority,
): readonly RelayIssue[] {
  const q = rawQuery.trim().toLowerCase()
  if (!q && st === "all" && pr === "all") {
    return all
  }
  return all.filter((item) => {
    if (st !== "all" && item.status !== st) return false
    if (pr !== "all" && item.priority !== pr) return false
    if (
      q &&
      !item.title.toLowerCase().includes(q) &&
      !item.id.toLowerCase().includes(q) &&
      !item.owner.toLowerCase().includes(q) &&
      !item.team.toLowerCase().includes(q)
    ) {
      return false
    }
    return true
  })
}

export function computeRelayStats(all: readonly RelayIssue[]) {
  let open = 0
  let inProgress = 0
  let done = 0
  for (const item of all) {
    if (item.status === "open") open += 1
    else if (item.status === "in-progress") inProgress += 1
    else done += 1
  }
  return { total: all.length, open, inProgress, done }
}

export function formatRelayRange(
  range: { readonly start: number; readonly end: number },
  total: number,
): string {
  if (total === 0) return "0 matching issues"
  const first = Math.min(range.start + 1, total)
  const last = Math.min(range.end, total)
  const mounted = Math.max(0, last - first + 1)
  return `Rows ${first.toLocaleString("en-US")}–${last.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} · ${mounted} mounted`
}

export async function runCycleStatus(
  issue: RelayIssue,
  setError: (msg: string) => void,
): Promise<void> {
  setError("")
  try {
    await updateRelayIssueStatus(issue.id, nextIssueStatus(issue.status))
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error))
  }
}

export async function runPromotePinned(id: string, setError: (msg: string) => void): Promise<void> {
  setError("")
  try {
    await promotePinnedRelayIssue(id)
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error))
  }
}

export async function runCreateIssue(
  title: string,
  priority: IssuePriority,
  team: string,
  setError: (msg: string) => void,
): Promise<void> {
  setError("")
  try {
    await createRelayIssue({
      title,
      priority,
      owner: "Mara Vance",
      team,
    })
  } catch (error) {
    setError(error instanceof Error ? error.message : String(error))
  }
}

export async function runDetailStatusUpdate(
  current: RelayIssue | undefined,
  nextStatus: IssueStatus,
  onSuccess: (updated: RelayIssue, message: string) => void,
  onError: (message: string) => void,
): Promise<void> {
  if (!current) return
  onError("")
  try {
    const updated = await updateRelayIssueStatus(current.id, nextStatus)
    // A newer change may have superseded this one; report what was saved.
    onSuccess(updated, `Status updated to "${updated.status}"`)
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err))
  }
}

export async function runDetailComment(
  current: RelayIssue | undefined,
  rawBody: string,
  onSuccess: (updated: RelayIssue) => void,
  onError: (message: string) => void,
): Promise<void> {
  const body = rawBody.trim()
  if (!current || !body) return
  onError("")
  try {
    const updated = await addRelayIssueComment(current.id, "Mara Vance", body)
    onSuccess(updated)
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err))
  }
}
