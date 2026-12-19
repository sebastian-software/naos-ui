import { describe, expect, it, vi } from "vitest"

import { action, bindAction, formAction, isNaosFormAction } from "./index.js"

describe("action", () => {
  it("commits reducer results and reports them through state and data", async () => {
    const counter = action((previous: number, step: number) => previous + step, 0)

    await expect(counter.submit(2)).resolves.toBe(2)
    await expect(counter.submit(3)).resolves.toBe(5)

    expect(counter.state()).toBe(5)
    expect(counter.data()).toBe(5)
    expect(counter.error()).toBeUndefined()
    expect(counter.pending()).toBe(false)
  })

  it("runs submissions sequentially and hands each the committed predecessor state", async () => {
    const order: string[] = []
    let releaseFirst: () => void = () => {}
    const sequential = action(async (previous: string[], label: string) => {
      order.push(`start:${label}:${previous.join("+") || "none"}`)
      if (label === "first") {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve
        })
      }
      order.push(`end:${label}`)
      return [...previous, label]
    }, [] as string[])

    const first = sequential.submit("first")
    const second = sequential.submit("second")
    expect(sequential.pending()).toBe(true)

    await Promise.resolve()
    releaseFirst()
    await expect(first).resolves.toEqual(["first"])
    await expect(second).resolves.toEqual(["first", "second"])

    expect(order).toEqual(["start:first:none", "end:first", "start:second:first", "end:second"])
    expect(sequential.pending()).toBe(false)
  })

  it("reports thrown errors and keeps the previous committed state", async () => {
    const failure = new Error("save failed")
    const failing = action((previous: number) => {
      if (previous >= 1) throw failure
      return previous + 1
    }, 0)

    await failing.submit()
    await expect(failing.submit()).rejects.toBe(failure)

    expect(failing.error()).toBe(failure)
    expect(failing.state()).toBe(1)

    await expect(failing.submit()).rejects.toBe(failure)
    expect(failing.state()).toBe(1)
  })

  it("provides an AbortSignal per invocation and aborts it on reset", async () => {
    let observedSignal: AbortSignal | null = null
    const slow = action(async (_previous: string, _payload: void, { signal }) => {
      observedSignal = signal
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        })
      })
      return "never"
    }, "initial")

    const pending = slow.submit().catch((error: unknown) => error)
    await Promise.resolve()
    expect(observedSignal).not.toBeNull()
    expect(observedSignal!.aborted).toBe(false)

    slow.reset()
    expect(observedSignal!.aborted).toBe(true)
    const settled = await pending
    expect((settled as DOMException).name).toBe("AbortError")
    expect(slow.state()).toBe("initial")
    expect(slow.error()).toBeUndefined()
    expect(slow.pending()).toBe(false)
  })

  it("aborts in-flight work on dispose and rejects later submissions", async () => {
    let observedSignal: AbortSignal | null = null
    const disposable = action(async (_previous: number, _payload: void, { signal }) => {
      observedSignal = signal
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        })
      })
      return 1
    }, 0)

    const pending = disposable.submit().catch(() => "aborted")
    await Promise.resolve()
    disposable.dispose()

    expect(observedSignal!.aborted).toBe(true)
    await expect(pending).resolves.toBe("aborted")
    await expect(disposable.submit()).rejects.toThrow("disposed action")
  })

  it("delivers one consistent snapshot when reset cancels a pending submission", async () => {
    const snapshots: Array<{ pending: boolean; state: string }> = []
    const slow = action(async (_previous: string, _payload: void, { signal }) => {
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        })
      })
      return "done"
    }, "initial")

    bindAction(slow, ({ pending, state }) => {
      snapshots.push({ pending, state })
    })

    const pending = slow.submit().catch(() => {})
    await Promise.resolve()
    expect(slow.pending()).toBe(true)

    slow.reset()
    // The reset notification itself must already be consistent.
    expect(snapshots.at(-1)).toEqual({ pending: false, state: "initial" })
    const countAfterReset = snapshots.length

    await pending
    await Promise.resolve()
    // The aborted submission's cleanup must not re-notify or underflow.
    expect(snapshots.length).toBe(countAfterReset)
    expect(slow.pending()).toBe(false)
  })

  it("notifies subscribers on pending transitions and settlements", async () => {
    const events: Array<{ pending: boolean; state: number }> = []
    const counted = action((previous: number) => previous + 1, 0)

    const cleanup = bindAction(counted, ({ pending, state }) => {
      events.push({ pending, state })
    })

    await counted.submit()
    cleanup()
    await counted.submit()

    expect(events[0]).toEqual({ pending: false, state: 0 })
    expect(events).toContainEqual({ pending: true, state: 0 })
    expect(events).toContainEqual({ pending: false, state: 1 })
    expect(events.at(-1)).toEqual({ pending: false, state: 1 })
  })

  it("reports settlements through onSettled", async () => {
    const settlements: Array<{ error?: unknown; state: unknown }> = []
    const failure = new Error("nope")
    const observed = action(
      (previous: number, step: number) => {
        if (step < 0) throw failure
        return previous + step
      },
      0,
      { onSettled: (result) => settlements.push(result) },
    )

    await observed.submit(2)
    await observed.submit(-1).catch(() => {})

    expect(settlements).toEqual([{ state: 2 }, { error: failure, state: 2 }])
  })

  it("keeps a committed submission when onSettled throws and reports the error once", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const failure = new Error("onSettled boom")
      const onSettled = vi.fn(() => {
        throw failure
      })
      const observed = action((previous: number, step: number) => previous + step, 0, {
        onSettled,
      })

      await expect(observed.submit(2)).resolves.toBe(2)
      expect(observed.state()).toBe(2)
      expect(observed.error()).toBeUndefined()
      expect(observed.pending()).toBe(false)
      expect(onSettled).toHaveBeenCalledTimes(1)
      expect(onSettled).toHaveBeenCalledWith({ state: 2 })
      await Promise.resolve()
      expect(reportError).toHaveBeenCalledWith(failure)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("calls onSettled once for a failed submission even when it throws", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const failure = new Error("reducer failed")
      const onSettled = vi.fn(() => {
        throw new Error("onSettled boom")
      })
      const observed = action(
        (): number => {
          throw failure
        },
        0,
        { onSettled },
      )

      await expect(observed.submit()).rejects.toBe(failure)
      expect(onSettled).toHaveBeenCalledTimes(1)
      expect(onSettled).toHaveBeenCalledWith({ error: failure, state: 0 })
      expect(observed.pending()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("queues a submit started by a subscriber behind the one that notified it", async () => {
    const order: string[] = []
    const queued = action(async (previous: string, payload: string) => {
      order.push(payload)
      return `${previous}>${payload}`
    }, "start")
    let second: Promise<string> | undefined
    let started = false
    const unsubscribe = queued.subscribe(() => {
      if (started || !queued.pending()) return
      started = true
      second = queued.submit("second")
    })

    const first = queued.submit("first")
    unsubscribe()

    await expect(first).resolves.toBe("start>first")
    await expect(second).resolves.toBe("start>first>second")
    expect(order).toEqual(["first", "second"])
  })

  it("reports onSettled after the pending state settled", async () => {
    const seen: boolean[] = []
    const snapshots: boolean[] = []
    const observed: ReturnType<typeof action<number, number>> = action(
      (previous: number, step: number) => previous + step,
      0,
      {
        onSettled: ({ state }) => {
          seen.push(observed.pending())
          if (state === 1) void observed.submit(2)
        },
      },
    )
    bindAction(observed, ({ pending }) => snapshots.push(pending))

    await observed.submit(1)
    await vi.waitFor(() => expect(observed.state()).toBe(3))

    expect(seen).toEqual([false, false])
    expect(snapshots).toEqual([false, true, false, true, false])
  })

  it("clears pending() when disposed during a submission", async () => {
    const slow = action(async (_previous: number, _payload: void, { signal }) => {
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        })
      })
      return 1
    }, 0)

    const first = slow.submit().catch(() => "aborted")
    const queued = slow.submit().catch(() => "aborted")
    await Promise.resolve()
    expect(slow.pending()).toBe(true)

    slow.dispose()

    expect(slow.pending()).toBe(false)
    await expect(first).resolves.toBe("aborted")
    await expect(queued).resolves.toBe("aborted")
    expect(slow.pending()).toBe(false)
  })

  it("isolates throwing subscribers from submissions", async () => {
    const reportError = vi.fn()
    vi.stubGlobal("reportError", reportError)
    try {
      const counter = action((previous: number) => previous + 1, 0)
      const failure = new Error("listener boom")
      const later = vi.fn()
      counter.subscribe(() => {
        throw failure
      })
      counter.subscribe(later)

      const first = counter.submit()
      expect(counter.pending()).toBe(true)
      await expect(first).resolves.toBe(1)
      expect(counter.pending()).toBe(false)
      await expect(counter.submit()).resolves.toBe(2)
      expect(counter.pending()).toBe(false)
      expect(counter.state()).toBe(2)
      // Every notification reached the later subscriber.
      expect(later).toHaveBeenCalledTimes(4)
      await Promise.resolve()
      expect(reportError).toHaveBeenCalledTimes(4)
      expect(reportError).toHaveBeenCalledWith(failure)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("formAction", () => {
  function setupForm(html: string) {
    document.body.innerHTML = `<form>${html}</form>`
    const form = document.querySelector("form")
    if (!form) throw new Error("Missing test form.")
    return form
  }

  it("routes valid submits through the reducer with the form data", async () => {
    const form = setupForm(`<input name="note" value="ship it"><button>Save</button>`)
    const saved: string[] = []
    const save = formAction(async (previous: number, formData) => {
      saved.push(String(formData.get("note")))
      return previous + 1
    }, 0)

    const cleanup = save.enhance(form)
    const event = new Event("submit", { bubbles: true, cancelable: true })
    form.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    await vi.waitFor(() => {
      expect(save.state()).toBe(1)
    })
    expect(saved).toEqual(["ship it"])
    cleanup()

    const afterCleanup = new Event("submit", { bubbles: true, cancelable: true })
    form.dispatchEvent(afterCleanup)
    expect(afterCleanup.defaultPrevented).toBe(false)
  })

  it("leaves invalid forms to native constraint validation", () => {
    const form = setupForm(`<input name="note" required><button>Save</button>`)
    const reducer = vi.fn((previous: number) => previous + 1)
    const save = formAction(reducer, 0)

    save.enhance(form)
    const event = new Event("submit", { bubbles: true, cancelable: true })
    form.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(reducer).not.toHaveBeenCalled()
  })

  it.each(["form", "submitter"] as const)(
    "keeps invalid draft submissions enhanced when the %s bypasses validation",
    async (bypass) => {
      const form = setupForm(`
        <input name="note" required>
        <button name="intent" value="draft">Save draft</button>
        <button name="intent" value="publish">Publish</button>
      `)
      const [draft, publish] = form.querySelectorAll("button")
      if (!draft || !publish) throw new Error("Missing test submitters.")
      if (bypass === "form") form.noValidate = true
      else draft.formNoValidate = true
      const reducer = vi.fn((previous: number, formData: FormData) => {
        expect(formData.get("note")).toBe("")
        expect(formData.get("intent")).toBe("draft")
        return previous + 1
      })
      const save = formAction(reducer, 0)
      const cleanup = save.enhance(form)

      const dispatchWith = (submitter: HTMLButtonElement) =>
        form.dispatchEvent(
          new SubmitEvent("submit", { submitter, bubbles: true, cancelable: true }),
        )
      expect(dispatchWith(draft)).toBe(false)
      await vi.waitFor(() => expect(save.state()).toBe(1))

      form.noValidate = false
      expect(dispatchWith(publish)).toBe(true)
      expect(reducer).toHaveBeenCalledTimes(1)
      cleanup()
    },
  )

  it("leaves formmethod=dialog submitters to the browser", async () => {
    const form = setupForm(`
      <input name="note" value="x">
      <button value="save">Save</button>
      <button formmethod="dialog" value="cancel">Cancel</button>
    `)
    const [save, cancel] = form.querySelectorAll("button")
    if (!save || !cancel) throw new Error("Missing test submitters.")
    const reducer = vi.fn((previous: number) => previous + 1)
    const submit = formAction(reducer, 0)
    const cleanup = submit.enhance(form)

    const dispatchWith = (submitter: HTMLButtonElement) =>
      form.dispatchEvent(new SubmitEvent("submit", { submitter, bubbles: true, cancelable: true }))
    expect(dispatchWith(cancel)).toBe(true)
    expect(reducer).not.toHaveBeenCalled()

    expect(dispatchWith(save)).toBe(false)
    await vi.waitFor(() => expect(submit.state()).toBe(1))
    cleanup()
  })

  it.each(["dialog", "DIALOG"])(
    'leaves <form method="%s"> submissions to the browser',
    async (method) => {
      const form = setupForm(`
        <input name="note" value="x">
        <button value="close">Close</button>
        <button formmethod="post" value="save">Save</button>
      `)
      form.setAttribute("method", method)
      const [close, save] = form.querySelectorAll("button")
      if (!close || !save) throw new Error("Missing test submitters.")
      const reducer = vi.fn((previous: number) => previous + 1)
      const submit = formAction(reducer, 0)
      const cleanup = submit.enhance(form)

      const plain = new Event("submit", { bubbles: true, cancelable: true })
      expect(form.dispatchEvent(plain)).toBe(true)
      expect(
        form.dispatchEvent(
          new SubmitEvent("submit", { submitter: close, bubbles: true, cancelable: true }),
        ),
      ).toBe(true)
      expect(reducer).not.toHaveBeenCalled()

      // A submitter that overrides the method with a non-dialog one is enhanced.
      expect(
        form.dispatchEvent(
          new SubmitEvent("submit", { submitter: save, bubbles: true, cancelable: true }),
        ),
      ).toBe(false)
      await vi.waitFor(() => expect(submit.state()).toBe(1))
      cleanup()
    },
  )

  it.each([
    ["post", false],
    ["dialog", true],
  ] as const)(
    "reads method=%s even when a control is named getAttribute",
    async (method, leftToBrowser) => {
      const form = setupForm(`<input name="getAttribute" value="x"><button>Send</button>`)
      form.setAttribute("method", method)
      // Browsers expose a control named "getAttribute" as a form property that
      // shadows the method. happy-dom does not, and calls getAttribute itself,
      // so stand in for the shadowed method only where the listener reads it.
      Object.defineProperty(form, "getAttribute", {
        value(this: HTMLFormElement, name: string) {
          if (name === "method") throw new TypeError("form.getAttribute is not a function")
          return Element.prototype.getAttribute.call(this, name)
        },
      })
      const reducer = vi.fn((previous: number) => previous + 1)
      const submit = formAction(reducer, 0)
      const cleanup = submit.enhance(form)

      const event = new Event("submit", { bubbles: true, cancelable: true })
      expect(form.dispatchEvent(event)).toBe(leftToBrowser)
      if (leftToBrowser) expect(reducer).not.toHaveBeenCalled()
      else await vi.waitFor(() => expect(submit.state()).toBe(1))
      cleanup()
    },
  )

  it("is brand-detectable without importing the package", () => {
    const save = formAction((previous: number) => previous, 0)
    expect(isNaosFormAction(save)).toBe(true)
    expect(isNaosFormAction(action((previous: number) => previous, 0))).toBe(false)
    expect(isNaosFormAction("/api/save")).toBe(false)
    expect((save as unknown as Record<PropertyKey, unknown>)[Symbol.for("naos.form.action")]).toBe(
      true,
    )
  })

  it("removes form listeners on dispose", () => {
    const form = setupForm(`<input name="note" value="x"><button>Save</button>`)
    const reducer = vi.fn((previous: number) => previous + 1)
    const save = formAction(reducer, 0)

    save.enhance(form)
    save.dispose()

    const event = new Event("submit", { bubbles: true, cancelable: true })
    form.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(reducer).not.toHaveBeenCalled()
  })
})
