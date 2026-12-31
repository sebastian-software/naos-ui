import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.goto("/testing-harness.html")
  await page.waitForFunction(() => window.harness !== undefined)
})

test("@naos-ui/testing drives a compiled component through props and attributes", async ({
  page,
}) => {
  const seen = await page.evaluate(async () => {
    const { flush, mount } = window.harness
    const detail = await mount("tasks-task-detail", {
      attrs: { "task-owner": "Mara" },
      props: { taskStatus: "done", taskTitle: "Ship it" },
    })
    const read = () => ({
      owner: detail.queryPart("owner")?.textContent,
      // Rendered by <tasks-status-badge>, inside its own shadow root.
      status: detail.queryPart("badge")?.textContent,
      title: detail.query("h2")?.textContent,
    })

    const mounted = read()
    await detail.setProps({ taskStatus: "open", taskTitle: "Fix it" })
    const props = read()
    await detail.setAttrs({ "task-owner": "Jonas" })
    const attrs = read()
    await detail.setAttrs({ "task-owner": null })
    const removed = read()
    Object.assign(detail.element, { taskStatus: "done", taskTitle: "Done" })
    await flush()
    const flushed = read()

    const { container, element } = detail
    const connected = [element.isConnected, container.isConnected]
    detail.unmount()
    return {
      attrs,
      connected,
      flushed,
      mounted,
      props,
      removed,
      unmounted: [element.isConnected, container.isConnected],
    }
  })

  expect(seen).toEqual({
    mounted: { owner: "Owner: Mara", status: "Done", title: "Ship it" },
    props: { owner: "Owner: Mara", status: "Open", title: "Fix it" },
    attrs: { owner: "Owner: Jonas", status: "Open", title: "Fix it" },
    removed: { owner: "Owner: ", status: "Open", title: "Fix it" },
    flushed: { owner: "Owner: ", status: "Done", title: "Done" },
    connected: [true, true],
    unmounted: [false, false],
  })
})

test("@naos-ui/testing queries nested shadow roots and captures events from real clicks", async ({
  page,
}) => {
  const board = await page.evaluateHandle(() => window.harness.mount("tasks-board"))
  const opened = await board.evaluateHandle((mounted) =>
    mounted.capture<{ id: string }>("naos-open-task"),
  )

  // The tasks come from a resource, which flush() doesn't wait for. Each part
  // sits one shadow root deeper: board > task list > status badge.
  const task = page.getByRole("button", { name: /Ship typed router params/ })
  await expect(task).toBeVisible()
  expect(
    await board.evaluate((mounted) => [
      mounted.queryPart("task-title")?.textContent,
      mounted.queryPart("badge")?.textContent,
      mounted.queryPart("no-such-part"),
    ]),
  ).toEqual(["Ship typed router params", "Done", null])

  await task.click()
  expect(await opened.evaluate(({ count, details }) => ({ count, details }))).toEqual({
    count: 1,
    details: [{ id: "ship-router" }],
  })

  await board.evaluate((mounted) => {
    mounted.unmount()
    mounted.element.dispatchEvent(new CustomEvent("naos-open-task"))
  })
  await expect(page.locator("tasks-board")).toHaveCount(0)
  expect(await opened.evaluate(({ count }) => count)).toBe(1)
})
