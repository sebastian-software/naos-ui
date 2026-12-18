import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import {
  createRelayIssue,
  nextIssueStatus,
  runDetailStatusUpdate,
  relayIssuesResource,
  updateRelayIssueStatus,
  type IssueStatus,
  type RelayIssue,
} from "./relay-store.ts"
import { setXrayLatency, setXraySimulateError } from "./xray-store.ts"

function visibleIssue(id: string): RelayIssue | undefined {
  const snapshot = relayIssuesResource.snapshot()
  return snapshot.status === "success" ? snapshot.data.find((item) => item.id === id) : undefined
}

function startStatusChange(
  id: string,
  options: { latencyMs: number; fail?: boolean },
): { status: IssueStatus; done: Promise<RelayIssue> } {
  const status = nextIssueStatus(visibleIssue(id)!.status)
  setXrayLatency(options.latencyMs)
  setXraySimulateError(options.fail ?? false)
  return { status, done: updateRelayIssueStatus(id, status) }
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

// The board keeps the list subscribed; do the same so the resource holds data.
let unsubscribe: () => void = () => {}
beforeAll(() => {
  unsubscribe = relayIssuesResource.subscribe(() => {})
})
afterAll(() => unsubscribe())

afterEach(() => {
  setXrayLatency(140)
  setXraySimulateError(false)
})

describe("overlapping Relay status changes", () => {
  it("confirms both issues when the changes settle in order", async () => {
    const first = startStatusChange("RLY-9999", { latencyMs: 20 })
    const second = startStatusChange("RLY-9998", { latencyMs: 40 })
    expect(visibleIssue("RLY-9999")?.updatedAt).toBe("saving...")

    await Promise.all([first.done, second.done])
    await settled()

    expect(visibleIssue("RLY-9999")).toMatchObject({ status: first.status, updatedAt: "just now" })
    expect(visibleIssue("RLY-9998")).toMatchObject({ status: second.status, updatedAt: "just now" })
  })

  it("confirms both issues when the newer change settles first", async () => {
    const first = startStatusChange("RLY-9997", { latencyMs: 40 })
    const second = startStatusChange("RLY-9996", { latencyMs: 5 })

    await Promise.all([first.done, second.done])
    await settled()

    expect(visibleIssue("RLY-9997")).toMatchObject({ status: first.status, updatedAt: "just now" })
    expect(visibleIssue("RLY-9996")).toMatchObject({ status: second.status, updatedAt: "just now" })
  })

  it("keeps a failed change rolled back when a later change succeeds", async () => {
    const before = visibleIssue("RLY-9995")
    const first = startStatusChange("RLY-9995", { latencyMs: 20, fail: true })
    const second = startStatusChange("RLY-9994", { latencyMs: 40 })

    await expect(first.done).rejects.toThrow("503")
    await second.done
    await settled()

    expect(visibleIssue("RLY-9995")).toEqual(before)
    expect(visibleIssue("RLY-9994")).toMatchObject({ status: second.status, updatedAt: "just now" })
  })

  it("keeps the newer status when an older change on the same issue lands last", async () => {
    const older = startStatusChange("RLY-9993", { latencyMs: 40 })
    const newerStatus = nextIssueStatus(older.status)
    setXrayLatency(5)
    const newer = updateRelayIssueStatus("RLY-9993", newerStatus)

    await Promise.all([older.done, newer])
    await settled()

    expect(visibleIssue("RLY-9993")).toMatchObject({ status: newerStatus, updatedAt: "just now" })
  })

  it("applies a status change made while the issue is still being created", async () => {
    setXrayLatency(40)
    const creating = createRelayIssue({
      title: "Queued behind create",
      priority: "high",
      owner: "Mara Vance",
      team: "Data",
    })
    await Promise.resolve()
    const created = relayIssuesResource.snapshot()
    const id = created.status === "success" ? created.data[0]!.id : ""
    expect(visibleIssue(id)?.title).toBe("Queued behind create")

    setXrayLatency(5)
    const changed = updateRelayIssueStatus(id, "done")
    await Promise.all([creating, changed])
    await settled()

    expect(visibleIssue(id)).toMatchObject({ status: "done", title: "Queued behind create" })
  })

  it("reports the saved status when a newer change superseded the request", async () => {
    const issue = visibleIssue("RLY-9992")!
    const olderStatus = nextIssueStatus(issue.status)
    const newerStatus = nextIssueStatus(olderStatus)
    const messages: string[] = []

    setXrayLatency(40)
    const older = runDetailStatusUpdate(
      issue,
      olderStatus,
      (_, message) => messages.push(message),
      () => {},
    )
    setXrayLatency(5)
    await updateRelayIssueStatus("RLY-9992", newerStatus)
    await older

    expect(messages).toEqual([`Status updated to "${newerStatus}"`])
  })
})
