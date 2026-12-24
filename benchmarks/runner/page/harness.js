// In-page benchmark harness.
//
// `installHarness` is serialized with Function#toString() and injected into
// every benchmark page before any app code runs, so it MUST stay fully
// self-contained (no imports, no references to module scope). The runner also
// calls it once in Node with a plain object to read the benchmark metadata
// (op names, throttling factors), so nothing here may touch the DOM at
// install time.
//
// Because the harness is injected by the runner and not baked into the built
// variants, an old baseline build is always measured with the current harness.
//
// Apps do not ship any driver code. The contract is purely a DOM contract
// (documented in ../../README.md): well-known ids/classes that the driver
// locates anywhere in the composed tree, through open shadow roots.

/** Script name of the injected driver, so CPU profiles can tell it from app code. */
export const HARNESS_SOURCE_URL = "naos-bench-harness.js"

export function installHarness(target) {
  const WARMUP = 5
  const TODO_COUNT = 100
  const BINDING_SOURCES = 20
  const SETTLE_TIMEOUT_MS = 5000

  // ----------------------------------------------------------------- timing

  const now = () => performance.now()

  /** Resolves after the next frame has been produced (rAF + a macrotask). */
  function afterFrame() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => resolve()
        channel.port2.postMessage(0)
      })
    })
  }

  /** Drains microtasks without yielding to the event loop (no frame can run). */
  async function drain() {
    for (let hop = 0; hop < 6; hop += 1) await Promise.resolve()
  }

  /** Lets pending rendering finish and the compositor go idle. */
  async function settle() {
    await afterFrame()
    await afterFrame()
    await new Promise((resolve) => setTimeout(resolve, 30))
  }

  /**
   * Runs `run` at the very start of a frame and reports
   *   script: the synchronous work of the interaction plus the complete
   *           microtask checkpoint that follows it (where Naos flushes),
   *   frame:  the main-thread rendering work of that same frame (style,
   *           layout, paint, commit),
   *   total:  script + frame, i.e. from the input until the frame showing the
   *           result has been produced.
   *
   * The interaction is dispatched from a requestAnimationFrame callback, so
   * rendering follows immediately and no idle wait for the next vsync can
   * leak into the measurement (that wait is up to 16.7 ms of pure noise when
   * an interaction is timed from an arbitrary task). A second rAF callback
   * registered for the same frame runs right after the first callback's
   * microtask checkpoint and before any style/layout work: that is the exact
   * end of `script`. A message posted from there is handled as the first task
   * after the frame was committed: the end of `frame`.
   *
   * `verify` runs at the end of `script`, before the frame is rendered: only
   * a state that is complete at that point is rendered by this frame. The
   * time verification takes is subtracted (it reads the DOM but never forces
   * style or layout). An app that is not done yet (it renders from a later
   * task, timer or animation frame) is followed frame by frame until a frame
   * starts with the expected state; that frame is then the end of the
   * measurement, so deferring work can never hide its rendering cost.
   *
   * `run` may be async as long as it only awaits microtasks (`drain()`); it
   * then still completes inside the same microtask checkpoint.
   */
  function timeOperation(run, verify) {
    return new Promise((resolve, reject) => {
      let start = 0
      let scriptEnd = 0
      let completed = true
      let failure = null
      /** Time spent verifying inside the measured window. */
      let excluded = 0

      /** Resolves after the frame that follows; reports whether it started in the expected state. */
      const checkedFrame = () =>
        new Promise((resolveFrame, rejectFrame) => {
          requestAnimationFrame(() => {
            try {
              const before = now()
              const result = verify()
              const cost = now() - before
              const channel = new MessageChannel()
              channel.port1.onmessage = () => {
                channel.port1.close()
                resolveFrame({ cost, end: now(), failure: result })
              }
              channel.port2.postMessage(0)
            } catch (error) {
              rejectFrame(error)
            }
          })
        })

      requestAnimationFrame(() => {
        start = now()
        try {
          const pending = run()
          if (pending) {
            completed = false
            pending.then(() => {
              completed = true
            }, reject)
          }
        } catch (error) {
          reject(error)
        }
      })

      requestAnimationFrame(() => {
        scriptEnd = now()
        try {
          if (completed) failure = verify()
        } catch (error) {
          reject(error)
          return
        }
        excluded = now() - scriptEnd
        const channel = new MessageChannel()
        channel.port1.onmessage = async () => {
          let frameEnd = now()
          channel.port1.close()
          try {
            if (!completed)
              throw new Error("operation did not finish within the microtask checkpoint")
            let frames = 1
            // Apps that render from a later task or frame. Naos and vanilla
            // never take this path.
            while (failure) {
              if (now() - start > SETTLE_TIMEOUT_MS)
                throw new Error(`verification failed: ${failure}`)
              const next = await checkedFrame()
              excluded += next.cost
              frameEnd = next.end
              frames += 1
              failure = next.failure
            }
            // Nothing may touch the result after the frame that was measured.
            const changed = verify()
            if (changed) throw new Error(`verification failed after the frame: ${changed}`)
            resolve({
              frame: frameEnd - scriptEnd - excluded,
              frames,
              script: scriptEnd - start,
              total: frameEnd - start - excluded,
            })
          } catch (error) {
            reject(error)
          }
        }
        channel.port2.postMessage(0)
      })
    })
  }

  // -------------------------------------------------------------- DOM utils

  /** Finds the Document/ShadowRoot that contains `selector`, piercing open shadow roots. */
  function findRoot(selector, root = document) {
    if (root.querySelector(selector)) return root
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) {
        const found = findRoot(selector, element.shadowRoot)
        if (found) return found
      }
    }
    return null
  }

  /** First match for `selector` inside `node`, piercing open shadow roots. */
  function deepFirst(node, selector) {
    const scope = node.shadowRoot ?? node
    const direct = scope.querySelector(selector)
    if (direct) return direct
    for (const element of scope.querySelectorAll("*")) {
      if (element.shadowRoot) {
        const found = deepFirst(element, selector)
        if (found) return found
      }
    }
    return null
  }

  /** Rendered text of `node`: shadow content when a shadow root exists, else children. */
  function deepText(node) {
    if (!node) return ""
    if (node.nodeType === 3) return node.data
    const scope = node.shadowRoot ?? node
    let text = ""
    for (const child of scope.childNodes) {
      if (child.nodeType === 3) text += child.data
      else if (child.nodeType === 1 && child.localName !== "style") text += deepText(child)
    }
    return text
  }

  function requireElement(element, description) {
    if (!element) throw new Error(`benchmark DOM contract: missing ${description}`)
    return element
  }

  /** Runs `action`, waits for the frame, then asserts `check()` (null/undefined = ok). */
  async function step(action, check) {
    action()
    await afterFrame()
    let failure = check ? check() : null
    const deadline = now() + SETTLE_TIMEOUT_MS
    while (failure && now() < deadline) {
      await afterFrame()
      failure = check()
    }
    if (failure) throw new Error(`benchmark setup check failed: ${failure}`)
  }

  // ------------------------------------------------------------------ table

  /**
   * `data.rows[id - 1]` is the label `buildData` gives the row with that id.
   * The runner generates it from shared/data.js, so every check below compares
   * the complete table (every id, label and selection class) with the model.
   */
  function tableContext(data) {
    if (!data?.rows) throw new Error("benchmark setup check failed: setup() got no expected rows")
    const root = requireElement(findRoot("#run"), "#run button")
    const button = (id) => requireElement(root.querySelector(`#${id}`), `#${id} button`)
    const rows = () => root.querySelectorAll("tbody tr")
    const cell = (row, index) => row.children[index]
    const id = (row) => (row ? deepText(cell(row, 0)).trim() : "")
    const label = (row) => (row ? deepText(cell(row, 1)).trim() : "")
    const selectLink = (row) =>
      requireElement(deepFirst(cell(row, 1), "a"), "select link in cell 2")
    const removeLink = (row) =>
      requireElement(deepFirst(cell(row, 2), "a"), "remove link in cell 3")
    const count = (expected) => () => {
      const actual = rows().length
      return actual === expected ? null : `expected ${expected} rows, found ${actual}`
    }
    /** Model rows with the ids `first .. first + length - 1` as `buildData` created them. */
    const range = (first, length) =>
      Array.from({ length }, (_, index) => {
        const text = data.rows[first + index - 1]
        if (text === undefined) throw new Error(`no expected label for row id ${first + index}`)
        return { id: first + index, label: text }
      })
    /** Compares every rendered row with `expected` (`[{ id, label }]`); null when equal. */
    const matches = (expected, selectedId = 0) => {
      const all = rows()
      if (all.length !== expected.length)
        return `expected ${expected.length} rows, found ${all.length}`
      for (let index = 0; index < all.length; index += 1) {
        const row = all[index]
        const model = expected[index]
        if (row.children.length !== 4)
          return `row ${index + 1}: expected 4 cells, found ${row.children.length}`
        if (id(row) !== String(model.id))
          return `row ${index + 1}: expected id ${model.id}, found "${id(row)}"`
        if (label(row) !== model.label)
          return `row ${index + 1}: expected label "${model.label}", found "${label(row)}"`
        if (row.classList.contains("danger") !== (model.id === selectedId))
          return `row ${index + 1}: ${model.id === selectedId ? "is not" : "must not be"} selected`
      }
      return null
    }
    const check = (expected, selectedId) => () => matches(expected, selectedId)
    return { button, check, count, id, label, matches, range, removeLink, root, rows, selectLink }
  }

  async function tableWarmupCreateClear(context) {
    for (let index = 0; index < WARMUP; index += 1) {
      await step(
        () => context.button("run").click(),
        context.check(context.range(index * 1000 + 1, 1000)),
      )
      await step(() => context.button("clear").click(), context.count(0))
    }
  }

  function tableBench() {
    return {
      ready: () => Boolean(findRoot("#run")),
      ops: {
        create1k: {
          label: "create 1,000 rows",
          throttle: 1,
          async setup(data) {
            const context = tableContext(data)
            await tableWarmupCreateClear(context)
            return {
              context,
              expected: context.range(WARMUP * 1000 + 1, 1000),
              target: context.button("run"),
            }
          },
          run: (state) => state.target.click(),
          verify: ({ context, expected }) => context.matches(expected),
        },
        replace1k: {
          label: "replace all 1,000 rows",
          throttle: 1,
          async setup(data) {
            const context = tableContext(data)
            for (let index = 0; index < WARMUP; index += 1) {
              await step(
                () => context.button("run").click(),
                context.check(context.range(index * 1000 + 1, 1000)),
              )
            }
            return {
              context,
              expected: context.range(WARMUP * 1000 + 1, 1000),
              target: context.button("run"),
            }
          },
          run: (state) => state.target.click(),
          verify: ({ context, expected }) => context.matches(expected),
        },
        update10th: {
          label: "update every 10th row of 1,000",
          throttle: 4,
          async setup(data) {
            const context = tableContext(data)
            const initial = context.range(1, 1000)
            /** The table after `updates` clicks on #update. */
            const updated = (updates) =>
              initial.map((row, index) =>
                index % 10 === 0 ? { id: row.id, label: row.label + " !!!".repeat(updates) } : row,
              )
            await step(() => context.button("run").click(), context.check(initial))
            for (let index = 0; index < 3; index += 1) {
              await step(() => context.button("update").click(), context.check(updated(index + 1)))
            }
            return { context, target: context.button("update"), updated }
          },
          reps: 5,
          run: (state) => state.target.click(),
          verify: ({ context, updated }, rep) => context.matches(updated(4 + rep)),
        },
        select: {
          label: "select row (highlight)",
          throttle: 4,
          async setup(data) {
            const context = tableContext(data)
            const expected = context.range(1, 1000)
            await step(() => context.button("run").click(), context.check(expected))
            for (const index of [9, 8, 7, 6, 4]) {
              await step(
                () => context.selectLink(context.rows()[index]).click(),
                context.check(expected, index + 1),
              )
            }
            const rows = context.rows()
            // Repetition n selects row n + 2 (rows 2..11).
            const targets = Array.from({ length: 10 }, (_, rep) =>
              context.selectLink(rows[rep + 1]),
            )
            return { context, expected, targets }
          },
          reps: 10,
          run: (state, rep) => state.targets[rep].click(),
          verify: ({ context, expected }, rep) => context.matches(expected, rep + 2),
        },
        swap: {
          label: "swap rows 2 and 999",
          throttle: 4,
          async setup(data) {
            const context = tableContext(data)
            const initial = context.range(1, 1000)
            const swapped = initial.slice()
            swapped[1] = initial[998]
            swapped[998] = initial[1]
            await step(() => context.button("run").click(), context.check(initial))
            for (let index = 0; index <= WARMUP; index += 1) {
              await step(
                () => context.button("swaprows").click(),
                context.check(index % 2 === 0 ? swapped : initial),
              )
            }
            return { context, initial, swapped, target: context.button("swaprows") }
          },
          reps: 6,
          run: (state) => state.target.click(),
          verify: ({ context, initial, swapped }, rep) =>
            context.matches(rep % 2 === 0 ? swapped : initial),
        },
        remove: {
          label: "remove one row",
          throttle: 2,
          async setup(data) {
            const context = tableContext(data)
            const model = context.range(1, 1000)
            await step(() => context.button("run").click(), context.check(model))
            const skip = 4
            for (let index = 0; index < WARMUP; index += 1) {
              const position = WARMUP - index + skip
              model.splice(position - 1, 1)
              await step(
                () => context.removeLink(context.rows()[position - 1]).click(),
                context.check(model.slice()),
              )
            }
            model.splice(skip + 1, 1)
            await step(
              () => context.removeLink(context.rows()[skip + 1]).click(),
              context.check(model.slice()),
            )
            /** The table after `removed` measured removals of the row that is then the 4th. */
            const after = (removed) => {
              const expected = model.slice()
              expected.splice(skip - 1, removed)
              return expected
            }
            return {
              after,
              context,
              skip,
              target: context.removeLink(context.rows()[skip - 1]),
            }
          },
          reps: 5,
          // Every repetition removes the row that is currently the 4th.
          between(state) {
            state.target = state.context.removeLink(state.context.rows()[state.skip - 1])
          },
          run: (state) => state.target.click(),
          verify: ({ after, context }, rep) => context.matches(after(rep + 1)),
        },
        create10k: {
          label: "create 10,000 rows",
          throttle: 1,
          async setup(data) {
            const context = tableContext(data)
            await tableWarmupCreateClear(context)
            return {
              context,
              expected: context.range(WARMUP * 1000 + 1, 10000),
              target: context.button("runlots"),
            }
          },
          run: (state) => state.target.click(),
          verify: ({ context, expected }) => context.matches(expected),
        },
        append1k: {
          label: "append 1,000 rows to 1,000",
          throttle: 1,
          async setup(data) {
            const context = tableContext(data)
            await tableWarmupCreateClear(context)
            await step(
              () => context.button("run").click(),
              context.check(context.range(WARMUP * 1000 + 1, 1000)),
            )
            return {
              context,
              expected: context.range(WARMUP * 1000 + 1, 2000),
              target: context.button("add"),
            }
          },
          run: (state) => state.target.click(),
          verify: ({ context, expected }) => context.matches(expected),
        },
        clear1k: {
          label: "clear 1,000 rows",
          throttle: 4,
          async setup(data) {
            const context = tableContext(data)
            await tableWarmupCreateClear(context)
            await step(
              () => context.button("run").click(),
              context.check(context.range(WARMUP * 1000 + 1, 1000)),
            )
            return { context, target: context.button("clear") }
          },
          reps: 3,
          between: ({ context }, rep) =>
            step(
              () => context.button("run").click(),
              context.check(context.range((WARMUP + rep) * 1000 + 1, 1000)),
            ),
          run: (state) => state.target.click(),
          verify: ({ context }) => context.count(0)(),
        },
      },
    }
  }

  // ---------------------------------------------------------------- todomvc

  function todoContext() {
    const root = requireElement(findRoot(".new-todo"), ".new-todo input")
    const input = root.querySelector(".new-todo")
    // `closest`, not `item.hidden`: a framework may keep the last row mounted
    // in a hidden ancestor (an inactive Naos `<Show>` branch does).
    const items = () =>
      [...root.querySelectorAll(".todo-list li")].filter((item) => !item.closest("[hidden]"))
    const toggle = (item) => requireElement(deepFirst(item, ".toggle"), ".toggle checkbox")
    const destroy = (item) => requireElement(deepFirst(item, ".destroy"), ".destroy button")
    const title = (item) => deepText(requireElement(deepFirst(item, "label"), "todo label")).trim()
    const toggleAll = () =>
      requireElement(root.querySelector(".toggle-all"), ".toggle-all checkbox")
    const remaining = () => {
      const counter = root.querySelector(".todo-count")
      return counter ? deepText(counter).replace(/\s+/g, " ").trim() : ""
    }
    /** Filter controls in document order: All, Active, Completed. */
    const filterLink = (index) =>
      requireElement(root.querySelectorAll(".filters a")[index], `filter control ${index}`)
    const add = (text) => {
      input.value = text
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
      input.dispatchEvent(new Event("change", { bubbles: true }))
      const key = {
        bubbles: true,
        cancelable: true,
        composed: true,
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
      }
      input.dispatchEvent(new KeyboardEvent("keydown", key))
      input.dispatchEvent(new KeyboardEvent("keyup", key))
    }
    /**
     * Compares the visible list with `expected` (`[{ title, completed }]`):
     * every title, completed class and checkbox, plus the counter, the
     * selected filter (0 All, 1 Active, 2 Completed) and the toggle-all box.
     * `active` is the number of active todos when the list is filtered.
     */
    const matches = (expected, { active, filter = 0 } = {}) => {
      const all = items()
      if (all.length !== expected.length)
        return `expected ${expected.length} todos, found ${all.length}`
      for (let index = 0; index < all.length; index += 1) {
        const item = all[index]
        const model = expected[index]
        if (title(item) !== model.title)
          return `todo ${index + 1}: expected title "${model.title}", found "${title(item)}"`
        if (item.classList.contains("completed") !== model.completed)
          return `todo ${index + 1}: ${model.completed ? "is not" : "must not be"} completed`
        if (toggle(item).checked !== model.completed)
          return `todo ${index + 1}: checkbox state does not match the completed class`
      }
      // Without todos the footer is hidden and its content does not matter.
      if (filter === 0 && expected.length === 0) return null
      const left = active ?? expected.filter((model) => !model.completed).length
      const counter = `${left} ${left === 1 ? "item" : "items"} left`
      if (remaining() !== counter) return `expected counter "${counter}", found "${remaining()}"`
      for (let index = 0; index < 3; index += 1) {
        if (filterLink(index).classList.contains("selected") !== (index === filter))
          return `filter ${index} ${index === filter ? "is not" : "must not be"} selected`
      }
      if (filter === 0 && toggleAll().checked !== (left === 0))
        return `toggle-all must ${left === 0 ? "" : "not "}be checked`
      return null
    }
    const check = (expected, options) => () => matches(expected, options)
    return { add, check, destroy, filterLink, input, items, matches, root, toggle, toggleAll }
  }

  const todoText = (index) => `Something to do ${index}`

  /** Model of `count` todos; `completed(index)` decides which ones are done. */
  const todoList = (count, completed = () => false, text = todoText) =>
    Array.from({ length: count }, (_, index) => ({
      completed: completed(index),
      title: text(index),
    }))

  /** Exercises add/toggle/delete on a handful of items so the hot paths are compiled. */
  async function todoWarmup(context) {
    const warmupText = (index) => `warmup ${index}`
    for (let round = 0; round < 2; round += 1) {
      for (let index = 0; index < WARMUP; index += 1) {
        await step(
          () => context.add(warmupText(index)),
          context.check(todoList(index + 1, undefined, warmupText)),
        )
      }
      let done = 0
      for (const item of context.items()) {
        done += 1
        const completed = done
        await step(
          () => context.toggle(item).click(),
          context.check(todoList(WARMUP, (index) => index < completed, warmupText)),
        )
      }
      const items = context.items()
      for (let index = items.length - 1; index >= 0; index -= 1) {
        await step(
          () => context.destroy(items[index]).click(),
          context.check(todoList(index, () => true, warmupText)),
        )
      }
    }
  }

  const everyOther = (index) => index % 2 === 0

  async function todoFill(context, completeEveryOther) {
    await step(
      () => {
        for (let index = 0; index < TODO_COUNT; index += 1) context.add(todoText(index))
      },
      context.check(todoList(TODO_COUNT)),
    )
    if (completeEveryOther) {
      await step(
        () => {
          const items = context.items()
          for (let index = 0; index < items.length; index += 2) context.toggle(items[index]).click()
        },
        context.check(todoList(TODO_COUNT, everyOther)),
      )
    }
  }

  /** 100 completed todos; returns their destroy buttons. */
  async function todoFillCompleted(context) {
    await todoFill(context, false)
    await step(
      () => {
        for (const item of context.items()) context.toggle(item).click()
      },
      context.check(todoList(TODO_COUNT, () => true)),
    )
    return context.items().map((item) => context.destroy(item))
  }

  function todoAddOp(stepped) {
    return {
      label: `add ${TODO_COUNT} todos${stepped ? " (one flush per interaction)" : " (Speedometer-style sync loop)"}`,
      throttle: 4,
      async setup() {
        const context = todoContext()
        await todoWarmup(context)
        return { context, expected: todoList(TODO_COUNT) }
      },
      reps: 3,
      between: ({ context }) =>
        step(() => {
          const items = context.items()
          for (let index = items.length - 1; index >= 0; index -= 1) {
            context.destroy(items[index]).click()
          }
        }, context.check([])),
      run: stepped
        ? async ({ context }) => {
            for (let index = 0; index < TODO_COUNT; index += 1) {
              context.add(todoText(index))
              await drain()
            }
          }
        : ({ context }) => {
            for (let index = 0; index < TODO_COUNT; index += 1) context.add(todoText(index))
          },
      verify({ context, expected }) {
        const failure = context.matches(expected)
        if (failure) return failure
        return context.input.value === "" ? null : "input was not cleared"
      },
    }
  }

  function todoCompleteOp(stepped) {
    return {
      label: `complete ${TODO_COUNT} todos one by one${stepped ? " (one flush per interaction)" : " (sync loop)"}`,
      throttle: 4,
      async setup() {
        const context = todoContext()
        await todoWarmup(context)
        await todoFill(context, false)
        return {
          context,
          expected: todoList(TODO_COUNT, () => true),
          targets: context.items().map((item) => context.toggle(item)),
        }
      },
      reps: 3,
      // Un-complete everything again; the checkboxes stay the same nodes.
      between: ({ context, targets }) =>
        step(
          () => {
            for (const target of targets) target.click()
          },
          context.check(todoList(TODO_COUNT)),
        ),
      run: stepped
        ? async ({ targets }) => {
            for (let index = 0; index < targets.length; index += 1) {
              targets[index].click()
              await drain()
            }
          }
        : ({ targets }) => {
            for (let index = 0; index < targets.length; index += 1) targets[index].click()
          },
      verify: ({ context, expected }) => context.matches(expected),
    }
  }

  function todoDeleteOp(stepped) {
    return {
      label: `delete ${TODO_COUNT} todos one by one${stepped ? " (one flush per interaction)" : " (sync loop)"}`,
      throttle: 4,
      async setup() {
        const context = todoContext()
        await todoWarmup(context)
        return { context, targets: await todoFillCompleted(context) }
      },
      reps: 3,
      async between(state) {
        state.targets = await todoFillCompleted(state.context)
      },
      run: stepped
        ? async ({ targets }) => {
            for (let index = targets.length - 1; index >= 0; index -= 1) {
              targets[index].click()
              await drain()
            }
          }
        : ({ targets }) => {
            for (let index = targets.length - 1; index >= 0; index -= 1) targets[index].click()
          },
      verify: ({ context }) => context.matches([]),
    }
  }

  function todoBench() {
    return {
      ready: () => Boolean(findRoot(".new-todo")),
      ops: {
        add100: todoAddOp(false),
        complete100: todoCompleteOp(false),
        delete100: todoDeleteOp(false),
        "add100-stepped": todoAddOp(true),
        "complete100-stepped": todoCompleteOp(true),
        "delete100-stepped": todoDeleteOp(true),
        "toggle-all": {
          label: `toggle all ${TODO_COUNT} todos`,
          throttle: 4,
          async setup() {
            const context = todoContext()
            await todoWarmup(context)
            await todoFill(context, false)
            const target = context.toggleAll()
            const states = [todoList(TODO_COUNT, () => true), todoList(TODO_COUNT)]
            await step(() => target.click(), context.check(states[0]))
            await step(() => target.click(), context.check(states[1]))
            return { context, states, target }
          },
          reps: 6,
          // Alternates between completing and un-completing all todos.
          run: (state) => state.target.click(),
          verify: ({ context, states }, rep) => context.matches(states[rep % 2]),
        },
        "filter-cycle": {
          label: "filter Active -> Completed -> All (one flush per interaction)",
          throttle: 4,
          async setup() {
            const context = todoContext()
            await todoWarmup(context)
            await todoFill(context, true)
            const all = todoList(TODO_COUNT, everyOther)
            const active = TODO_COUNT / 2
            const targets = [1, 2, 0].map((index) => context.filterLink(index))
            // Dry run with a frame per interaction: checks every intermediate state.
            await step(
              () => targets[0].click(),
              context.check(
                all.filter((todo) => !todo.completed),
                { active, filter: 1 },
              ),
            )
            await step(
              () => targets[1].click(),
              context.check(
                all.filter((todo) => todo.completed),
                { active, filter: 2 },
              ),
            )
            await step(() => targets[2].click(), context.check(all))
            return { context, expected: all, targets }
          },
          reps: 5,
          async run({ targets }) {
            for (let index = 0; index < targets.length; index += 1) {
              targets[index].click()
              await drain()
            }
          },
          verify: ({ context, expected }) => context.matches(expected),
        },
        "clear-completed": {
          label: `clear ${TODO_COUNT / 2} completed todos`,
          throttle: 4,
          async setup() {
            const context = todoContext()
            await todoWarmup(context)
            await todoFill(context, true)
            const target = requireElement(
              context.root.querySelector(".clear-completed"),
              ".clear-completed button",
            )
            // The active half of the initial todos survives every repetition.
            const survivors = todoList(TODO_COUNT, everyOther).filter((todo) => !todo.completed)
            return { context, survivors, target }
          },
          reps: 3,
          // Top up to 100 todos again and complete the 50 new ones.
          async between({ context, survivors }) {
            const added = (completed) =>
              todoList(
                TODO_COUNT / 2,
                () => completed,
                (index) => todoText(TODO_COUNT + index),
              )
            await step(
              () => {
                for (let index = 0; index < TODO_COUNT / 2; index += 1) {
                  context.add(todoText(TODO_COUNT + index))
                }
              },
              context.check([...survivors, ...added(false)]),
            )
            await step(
              () => {
                const items = context.items()
                for (let index = TODO_COUNT / 2; index < TODO_COUNT; index += 1) {
                  context.toggle(items[index]).click()
                }
              },
              context.check([...survivors, ...added(true)]),
            )
          },
          run: (state) => state.target.click(),
          verify: ({ context, survivors }) => context.matches(survivors),
        },
      },
    }
  }

  // ------------------------------------------------------------- components

  /**
   * `data.cards[id - 1]` is the `{ label, value }` that `buildCards` gives the
   * card with that id; `active` starts as `index % 3 === 0` within one mount.
   */
  function componentsContext(data) {
    if (!data?.cards) throw new Error("benchmark setup check failed: setup() got no expected cards")
    const root = requireElement(findRoot("#mount1k"), "#mount1k button")
    const button = (id) => requireElement(root.querySelector(`#${id}`), `#${id} button`)
    const items = () => root.querySelectorAll("[data-bench-item]")
    const part = (item, selector) =>
      requireElement(deepFirst(item, selector), `${selector} in component`)
    const count = (expected) => () => {
      const actual = items().length
      return actual === expected ? null : `expected ${expected} components, found ${actual}`
    }
    /**
     * Compares every component with the model: `total` cards with the ids
     * `first ..`, after `updates` clicks on #updateprops and `clicks` clicks on
     * every `.inc` button. Returns null when equal.
     */
    const matches = (first, total, { clicks = 0, updates = 0 } = {}) => {
      const all = items()
      if (all.length !== total) return `expected ${total} components, found ${all.length}`
      for (let index = 0; index < total; index += 1) {
        const item = all[index]
        const model = data.cards[first + index - 1]
        if (!model) throw new Error(`no expected card for id ${first + index}`)
        const label = deepText(part(item, ".label")).trim()
        if (label !== model.label)
          return `component ${index + 1}: expected label "${model.label}", found "${label}"`
        const value = deepText(part(item, ".value")).trim()
        if (value !== String(model.value + updates + clicks))
          return `component ${index + 1}: expected value ${model.value + updates + clicks}, found "${value}"`
        const active = (index % 3 === 0) !== (updates % 2 === 1)
        if (part(item, ".card").classList.contains("card--active") !== active)
          return `component ${index + 1}: ${active ? "is not" : "must not be"} active`
      }
      return null
    }
    const check = (first, total, options) => () => matches(first, total, options)
    return { button, check, count, items, matches, part, root }
  }

  async function componentsWarmup(context) {
    for (let index = 0; index < WARMUP; index += 1) {
      await step(() => context.button("mount1k").click(), context.check(index * 1000 + 1, 1000))
      await step(() => context.button("unmount").click(), context.count(0))
    }
  }

  function componentsMountOp(buttonId, total) {
    return {
      label: `mount ${total.toLocaleString("en-US")} stateful components`,
      throttle: 1,
      async setup(data) {
        const context = componentsContext(data)
        await componentsWarmup(context)
        return { context, target: context.button(buttonId) }
      },
      run: (state) => state.target.click(),
      verify: ({ context }) => context.matches(WARMUP * 1000 + 1, total),
    }
  }

  function componentsBench() {
    return {
      ready: () => Boolean(findRoot("#mount1k")),
      ops: {
        mount1k: componentsMountOp("mount1k", 1000),
        mount10k: componentsMountOp("mount10k", 10000),
        "update-props": {
          label: "update two props on each of 1,000 components",
          throttle: 4,
          async setup(data) {
            const context = componentsContext(data)
            await step(() => context.button("mount1k").click(), context.check(1, 1000))
            for (let index = 0; index < 3; index += 1) {
              await step(
                () => context.button("updateprops").click(),
                context.check(1, 1000, { updates: index + 1 }),
              )
            }
            return { context, target: context.button("updateprops") }
          },
          reps: 3,
          run: (state) => state.target.click(),
          verify: ({ context }, rep) => context.matches(1, 1000, { updates: 4 + rep }),
        },
        "update-state": {
          label: "update internal state of each of 1,000 components (click each)",
          throttle: 4,
          async setup(data) {
            const context = componentsContext(data)
            await step(() => context.button("mount1k").click(), context.check(1, 1000))
            const targets = [...context.items()].map((item) => context.part(item, ".inc"))
            for (let round = 0; round < 3; round += 1) {
              await step(
                () => {
                  for (let index = 0; index < targets.length; index += 1) targets[index].click()
                },
                context.check(1, 1000, { clicks: round + 1 }),
              )
            }
            return { context, targets }
          },
          reps: 3,
          run({ targets }) {
            for (let index = 0; index < targets.length; index += 1) targets[index].click()
          },
          verify: ({ context }, rep) => context.matches(1, 1000, { clicks: 4 + rep }),
        },
        unmount1k: {
          label: "unmount 1,000 components",
          throttle: 4,
          async setup(data) {
            const context = componentsContext(data)
            await componentsWarmup(context)
            await step(
              () => context.button("mount1k").click(),
              context.check(WARMUP * 1000 + 1, 1000),
            )
            return { context, target: context.button("unmount") }
          },
          reps: 3,
          between: ({ context }, rep) =>
            step(
              () => context.button("mount1k").click(),
              context.check((WARMUP + rep) * 1000 + 1, 1000),
            ),
          run: (state) => state.target.click(),
          verify: ({ context }) => context.count(0)(),
        },
      },
    }
  }

  // --------------------------------------------------------------- bindings

  function bindingsContext() {
    const root = requireElement(findRoot("#tick"), "#tick button")
    const target = root.querySelector("#tick")
    const cells = () => root.querySelectorAll("[data-bench-cell]")
    /** After `ticks` ticks, source `s` has been incremented ceil((ticks - s) / SOURCES) times. */
    const expected = (ticks, cellIndex) => {
      const source = cellIndex % BINDING_SOURCES
      return Math.max(0, Math.ceil((ticks - source) / BINDING_SOURCES))
    }
    /** Checks all four bindings of every cell. */
    const check = (ticks) => () => {
      const all = cells()
      if (all.length < 100) return `expected at least 100 cells, found ${all.length}`
      for (let index = 0; index < all.length; index += 1) {
        const cell = all[index]
        const value = expected(ticks, index)
        if (deepText(cell).trim() !== String(value)) return `cell ${index}: text is not ${value}`
        if (cell.getAttribute("data-value") !== String(value))
          return `cell ${index}: data-value is not ${value}`
        const parity = value % 2 === 0 ? "even" : "odd"
        if (
          !cell.classList.contains(parity) ||
          cell.classList.contains(parity === "even" ? "odd" : "even")
        )
          return `cell ${index}: wrong parity class`
        if (cell.style.getPropertyValue("--level").trim() !== String(value % 10)) {
          return `cell ${index}: wrong --level style`
        }
      }
      return null
    }
    return { cells, check, target }
  }

  function bindingsBench() {
    const WARM_TICKS = 2 * BINDING_SOURCES
    return {
      ready: () => Boolean(findRoot("#tick")),
      ops: {
        tick100: {
          label:
            "100 ticks, one of 20 sources changes per tick (2,000 bindings, one flush per tick)",
          throttle: 4,
          async setup() {
            const context = bindingsContext()
            for (let tick = 0; tick < WARM_TICKS; tick += 1) {
              await step(() => context.target.click(), context.check(tick + 1))
            }
            return { context, ticks: WARM_TICKS + 100 }
          },
          async run({ context }) {
            const target = context.target
            for (let tick = 0; tick < 100; tick += 1) {
              target.click()
              await drain()
            }
          },
          verify: ({ context, ticks }) => context.check(ticks)(),
        },
        tick1: {
          label: "1 tick: one source of 20 changes (2,000 bindings)",
          throttle: 4,
          async setup() {
            const context = bindingsContext()
            for (let tick = 0; tick < WARM_TICKS; tick += 1) {
              await step(() => context.target.click(), context.check(tick + 1))
            }
            return { context, ticks: WARM_TICKS + 1 }
          },
          reps: 10,
          run: ({ context }) => context.target.click(),
          verify: ({ context, ticks }, rep) => context.check(ticks + rep)(),
        },
      },
    }
  }

  // ----------------------------------------------------------- virtual-list

  const VLIST_ROW_HEIGHT = 32
  const VLIST_VIEWPORT_HEIGHT = 640
  const VLIST_WORDS = [
    "alpha",
    "bravo",
    "charlie",
    "delta",
    "echo",
    "foxtrot",
    "golf",
    "hotel",
    "india",
    "juliet",
    "kilo",
    "lima",
    "mike",
    "november",
    "oscar",
    "papa",
  ]

  function vlistExpectedLabel(id, updates) {
    const base = `Row ${id} · ${VLIST_WORDS[(id - 1) % VLIST_WORDS.length]}`
    return updates > 0 ? base + " !!!".repeat(updates) : base
  }

  function virtualListContext() {
    const root = findRoot("#vlist")
    if (!root) throw new Error("virtual-list root (#vlist) not found")
    const list = () => root.querySelector("#vlist")
    const button = (id) => root.querySelector(`#${id}`)

    const verifyWindow = ({ total, step = 1, updates = 0, scrollTop = null }) => {
      const container = list()
      if (!container) return "missing #vlist"
      const rendered = container.querySelectorAll('li[role="option"]')
      if (total === 0) {
        return rendered.length === 0 ? null : `expected 0 rows, found ${rendered.length}`
      }

      const effectiveScrollTop = scrollTop !== null ? scrollTop : container.scrollTop
      const visStart = Math.max(0, Math.floor(effectiveScrollTop / VLIST_ROW_HEIGHT))
      const visEnd = Math.min(
        total,
        Math.ceil((effectiveScrollTop + VLIST_VIEWPORT_HEIGHT) / VLIST_ROW_HEIGHT),
      )

      const isAllRowsDom = rendered.length === total
      let byPos = null
      if (!isAllRowsDom) {
        byPos = new Map()
        for (let i = 0; i < rendered.length; i += 1) {
          const el = rendered[i]
          const pos = Number(el.getAttribute("aria-posinset"))
          if (byPos.has(pos)) return `duplicate aria-posinset ${pos}`
          byPos.set(pos, el)
        }
        // Check spacer heights + rendered row heights sum to total * ROW_HEIGHT.
        const spacers = container.querySelectorAll("[data-naos-virtual-spacer]")
        let spacerSum = 0
        for (let i = 0; i < spacers.length; i += 1) {
          spacerSum += Number.parseFloat(spacers[i].style.blockSize) || 0
        }
        const expectedTotalPx = total * VLIST_ROW_HEIGHT
        const actualSumPx = spacerSum + rendered.length * VLIST_ROW_HEIGHT
        // Blink serializes CSSStyleDeclaration lengths with 6 significant digits
        // (e.g. 3199136px -> 3199140px), so allow 6-sig-fig rounding error.
        const tolerancePx = Math.max(1, Math.ceil(expectedTotalPx * 5e-6))
        if (Math.abs(actualSumPx - expectedTotalPx) > tolerancePx) {
          return `spacer+row sum ${actualSumPx}px !== expected ${expectedTotalPx}px`
        }
      }

      const expectedSetSize = String(total)
      for (let logical = visStart; logical < visEnd; logical += 1) {
        const el = isAllRowsDom ? rendered[logical] : byPos.get(logical + 1)
        if (!el) return `missing visible row at logical index ${logical} (pos ${logical + 1})`
        if (el.getAttribute("aria-setsize") !== expectedSetSize) {
          return `row ${logical}: aria-setsize ${el.getAttribute("aria-setsize")} !== ${expectedSetSize}`
        }
        if (el.getAttribute("aria-posinset") !== String(logical + 1)) {
          return `row ${logical}: aria-posinset ${el.getAttribute("aria-posinset")} !== ${logical + 1}`
        }
        const expectedId = logical * step + 1
        const actualId = el.querySelector(".vid")?.textContent ?? ""
        if (actualId !== String(expectedId)) {
          return `row ${logical}: id "${actualId}" !== "${expectedId}"`
        }
        const expectedLabel = vlistExpectedLabel(expectedId, logical % 10 === 0 ? updates : 0)
        const actualLabel = el.querySelector(".vlabel")?.textContent ?? ""
        if (actualLabel !== expectedLabel) {
          return `row ${logical}: label "${actualLabel}" !== "${expectedLabel}"`
        }
      }
      return null
    }

    const check = (spec) => () => verifyWindow(spec)
    return { button, check, list, verifyWindow }
  }

  function virtualListBench() {
    return {
      ready: () => Boolean(findRoot("#vlist")),
      ops: {
        create10k: {
          label: "create 10,000 rows",
          throttle: 1,
          async setup() {
            const context = virtualListContext()
            for (let i = 0; i < 2; i += 1) {
              await step(
                () => context.button("create10k").click(),
                context.check({ total: 10_000 }),
              )
              await step(() => context.button("clear").click(), context.check({ total: 0 }))
            }
            return { context, target: context.button("create10k") }
          },
          run: ({ target }) => target.click(),
          verify: ({ context }) => context.verifyWindow({ total: 10_000 }),
        },
        create100k: {
          label: "create 100,000 rows",
          throttle: 1,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            await step(() => context.button("clear").click(), context.check({ total: 0 }))
            return { context, target: context.button("create100k") }
          },
          run: ({ target }) => target.click(),
          verify: ({ context }) => context.verifyWindow({ total: 100_000 }),
        },
        create1m: {
          label: "create 1,000,000 rows",
          throttle: 1,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create1m").click(),
              context.check({ total: 1_000_000 }),
            )
            await step(() => context.button("clear").click(), context.check({ total: 0 }))
            return { context, target: context.button("create1m") }
          },
          run: ({ target }) => target.click(),
          verify: ({ context }) => context.verifyWindow({ total: 1_000_000 }),
        },
        scrollPage: {
          label: "scroll by one page (100k rows)",
          throttle: 4,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            const scroller = context.list()
            for (let i = 1; i <= 2; i += 1) {
              const targetTop = i * VLIST_VIEWPORT_HEIGHT
              await step(
                () => {
                  scroller.scrollTop = targetTop
                },
                context.check({ total: 100_000, scrollTop: targetTop }),
              )
            }
            await step(
              () => {
                scroller.scrollTop = 0
              },
              context.check({ total: 100_000, scrollTop: 0 }),
            )
            return { context, scroller }
          },
          reps: 5,
          run: ({ scroller }, rep) => {
            scroller.scrollTop = (rep + 1) * VLIST_VIEWPORT_HEIGHT
          },
          verify: ({ context }, rep) =>
            context.verifyWindow({
              total: 100_000,
              scrollTop: (rep + 1) * VLIST_VIEWPORT_HEIGHT,
            }),
        },
        flingEnd: {
          label: "fling to end (100k rows)",
          throttle: 4,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            const scroller = context.list()
            const endTop = 100_000 * VLIST_ROW_HEIGHT - VLIST_VIEWPORT_HEIGHT
            await step(
              () => {
                scroller.scrollTop = endTop
              },
              context.check({ total: 100_000, scrollTop: endTop }),
            )
            await step(
              () => {
                scroller.scrollTop = 0
              },
              context.check({ total: 100_000, scrollTop: 0 }),
            )
            return { context, endTop, scroller }
          },
          reps: 3,
          between: async ({ context, scroller }) => {
            await step(
              () => {
                scroller.scrollTop = 0
              },
              context.check({ total: 100_000, scrollTop: 0 }),
            )
          },
          run: ({ endTop, scroller }) => {
            scroller.scrollTop = endTop
          },
          verify: ({ context, endTop }) =>
            context.verifyWindow({ total: 100_000, scrollTop: endTop }),
        },
        jumpMiddle: {
          label: "jump to index 50,000 (100k rows)",
          throttle: 4,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            const scroller = context.list()
            const midTop = 50_000 * VLIST_ROW_HEIGHT
            await step(
              () => {
                scroller.scrollTop = midTop
              },
              context.check({ total: 100_000, scrollTop: midTop }),
            )
            await step(
              () => {
                scroller.scrollTop = 0
              },
              context.check({ total: 100_000, scrollTop: 0 }),
            )
            return { context, midTop, scroller }
          },
          reps: 3,
          between: async ({ context, scroller }) => {
            await step(
              () => {
                scroller.scrollTop = 0
              },
              context.check({ total: 100_000, scrollTop: 0 }),
            )
          },
          run: ({ midTop, scroller }) => {
            scroller.scrollTop = midTop
          },
          verify: ({ context, midTop }) =>
            context.verifyWindow({ total: 100_000, scrollTop: midTop }),
        },
        filter10pct: {
          label: "filter 100k rows to 10%",
          throttle: 4,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            await step(
              () => context.button("filter10").click(),
              context.check({ total: 10_000, step: 10 }),
            )
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            return { context, target: context.button("filter10") }
          },
          run: ({ target }) => target.click(),
          verify: ({ context }) => context.verifyWindow({ total: 10_000, step: 10 }),
        },
        update10th: {
          label: "update every 10th row of 100k",
          throttle: 4,
          async setup() {
            const context = virtualListContext()
            await step(
              () => context.button("create100k").click(),
              context.check({ total: 100_000 }),
            )
            await step(
              () => context.button("update10").click(),
              context.check({ total: 100_000, updates: 1 }),
            )
            return { context, target: context.button("update10") }
          },
          reps: 5,
          run: ({ target }) => target.click(),
          verify: ({ context }, rep) => context.verifyWindow({ total: 100_000, updates: 2 + rep }),
        },
      },
    }
  }

  // ----------------------------------------------- form, chat, news, dbmon

  /** Every match for `selector` in document order, piercing open shadow roots. */
  function deepAll(selector, node = document, found = []) {
    for (const element of (node.shadowRoot ?? node).querySelectorAll("*")) {
      if (element.matches(selector)) found.push(element)
      if (element.shadowRoot) deepAll(selector, element, found)
    }
    return found
  }

  const deepOne = (selector) => requireElement(deepFirst(document, selector), selector)

  /** Whether `element` or one of its ancestors, across shadow roots, has `hidden`. */
  function isHidden(element) {
    if (element.closest("[hidden]")) return true
    const { host } = element.getRootNode()
    return host ? isHidden(host) : false
  }

  /** Text directly inside `element`, without that of its child elements. */
  const ownText = (element) =>
    [...element.childNodes]
      .map((node) => (node.nodeType === 3 ? node.data : ""))
      .join("")
      .trim()

  /** Text of the first match, with all whitespace runs collapsed. */
  const textOf = (selector) => deepText(deepOne(selector)).replace(/\s+/g, " ").trim()

  /** Compares named values; the first difference as text, null when all are equal. */
  function difference(where, pairs) {
    for (const [name, actual, expected] of pairs) {
      if (actual !== expected)
        return `${where}: expected ${name} ${JSON.stringify(expected)}, found ${JSON.stringify(actual)}`
    }
    return null
  }

  /** Runs `action` for 0 .. count - 1 and lets every one of them flush on its own. */
  async function stepped(count, action) {
    for (let index = 0; index < count; index += 1) {
      action(index)
      await drain()
    }
  }

  /**
   * Sets the value the way a user edit does: past the property that React
   * defines on the element to track what it has written itself.
   */
  function enterValue(control, value) {
    const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), "value")
    set.call(control, value)
    control.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }))
  }

  // ------------------------------------------------------------------ dbmon

  function dbmonContext(data) {
    /** Compares every cell with tick `tick`; without a tick the table must be empty. */
    const matches = (tick) => {
      const model = tick === undefined ? [] : data.ticks[tick]
      const rows = deepAll(".dbmon tbody tr")
      if (rows.length !== model.length) return `expected ${model.length} rows, found ${rows.length}`
      for (let index = 0; index < rows.length; index += 1) {
        const [name, count, ...queries] = rows[index].children
        const database = model[index]
        const label = count.firstElementChild
        const failure =
          difference(`row ${index + 1}`, [
            ["cells", rows[index].children.length, 7],
            ["name", deepText(name).trim(), database.name],
            ["count", deepText(label).trim(), String(database.count)],
            ["count class", label.className, database.countClass],
          ]) ??
          queries
            .map((cell, position) => {
              const query = database.queries[position]
              const popover = requireElement(deepFirst(cell, ".popover"), ".popover in a query")
              return difference(`row ${index + 1}, query ${position + 1}`, [
                ["class", cell.className, query.className],
                ["elapsed", ownText(cell), query.elapsed],
                ["statement", deepText(popover).trim(), query.statement],
              ])
            })
            .find(Boolean)
        if (failure) return failure
      }
      return null
    }
    return { button: (id) => deepOne(`#${id}`), check: (tick) => () => matches(tick), matches }
  }

  function dbmonBench() {
    /** Shows tick 0 and then runs three warmup ticks. */
    async function start(data) {
      const context = dbmonContext(data)
      await step(() => context.button("mount").click(), context.check(0))
      const target = context.button("tick")
      for (let tick = 1; tick <= 3; tick += 1) await step(() => target.click(), context.check(tick))
      return { context, target }
    }
    return {
      ready: () => Boolean(findRoot("#tick")),
      ops: {
        mount: {
          label: "show 100 databases",
          throttle: 1,
          async setup(data) {
            const context = dbmonContext(data)
            for (let index = 0; index < WARMUP; index += 1) {
              await step(() => context.button("mount").click(), context.check(0))
              await step(() => context.button("unmount").click(), context.check())
            }
            return { context, target: context.button("mount") }
          },
          reps: 3,
          between: ({ context }) => step(() => context.button("unmount").click(), context.check()),
          run: ({ target }) => target.click(),
          verify: ({ context }) => context.matches(0),
        },
        tick: {
          label: "new data for all 100 databases",
          throttle: 4,
          setup: start,
          reps: 10,
          run: ({ target }) => target.click(),
          verify: ({ context }, rep) => context.matches(4 + rep),
        },
        tick20: {
          label: "20 ticks in a row (one flush per tick)",
          throttle: 1,
          setup: start,
          run: ({ target }) => stepped(20, () => target.click()),
          verify: ({ context }) => context.matches(23),
        },
      },
    }
  }

  // ------------------------------------------------------------------- chat

  function chatContext(data) {
    const composer = () => deepOne(".composer")
    const send = () => deepOne(".send")
    /** What the app must show; the ops change it together with the app. */
    const model = {
      active: 0,
      conversations: data.conversations.map((conversation) => conversation.slice()),
      draft: "",
      streaming: false,
    }
    const messages = () => model.conversations[model.active]
    const matches = () => {
      const all = deepAll(".message")
      const expected = messages()
      const count = model.draft.length
      const failure = difference("chat", [
        ["messages", all.length, expected.length],
        ["draft", composer().value, model.draft],
        ["draft length", textOf(".composer-count"), `${count} / 2000`],
        ["send disabled", send().disabled, count === 0 || model.streaming],
        [
          "status",
          textOf(".status"),
          model.streaming ? "Assistant is typing…" : `${expected.length} messages`,
        ],
        [
          "active tab",
          deepAll(".tab").findIndex((tab) => tab.classList.contains("tab--active")),
          model.active,
        ],
        ["active tabs", deepAll(".tab--active").length, 1],
      ])
      if (failure) return failure
      for (let index = 0; index < all.length; index += 1) {
        const { author, blocks } = expected[index]
        const rendered = [...all[index].querySelectorAll(".message-block")]
        const wrong =
          difference(`message ${index + 1}`, [
            ["author", deepText(all[index].querySelector(".message-author")).trim(), author],
            ["own", all[index].classList.contains("message--own"), author === "You"],
            ["blocks", rendered.length, blocks.length],
          ]) ??
          rendered
            .map((block, position) =>
              difference(`message ${index + 1}, block ${position + 1}`, [
                ["text", deepText(block), blocks[position].text],
                ["code", block.classList.contains("message-block--code"), blocks[position].code],
              ]),
            )
            .find(Boolean)
        if (wrong) return wrong
      }
      return null
    }
    return {
      /** Plays the server: one chunk of the reply. */
      chunk(chunk) {
        const { blocks } = messages().at(-1)
        if (chunk.start) blocks.push({ code: chunk.start === "code", text: chunk.text })
        else blocks.at(-1).text += chunk.text
        if (chunk.end) model.streaming = false
        window.dispatchEvent(new CustomEvent("bench-chunk", { detail: chunk }))
      },
      matches,
      send() {
        messages().push(
          { author: "You", blocks: [{ code: false, text: model.draft }] },
          { author: "Assistant", blocks: [] },
        )
        model.draft = ""
        model.streaming = true
        send().click()
      },
      switchTo(index) {
        model.active = index
        deepAll(".tab")[index].click()
      },
      type(text) {
        model.draft = text
        enterValue(composer(), text)
      },
    }
  }

  function chatBench() {
    const question = "Can you check the numbers for the last release, please?"
    /** Sends a message; the reply is still to come. */
    async function ask(context) {
      await step(() => context.type(question), context.matches)
      await step(() => context.send(), context.matches)
    }
    return {
      ready: () => Boolean(findRoot(".composer")),
      ops: {
        switch: {
          label: "switch between conversations of 200 messages",
          throttle: 1,
          async setup(data) {
            const context = chatContext(data)
            for (let index = 1; index <= WARMUP; index += 1)
              await step(() => context.switchTo(index % 5), context.matches)
            return { context }
          },
          reps: 5,
          run: ({ context }, rep) => context.switchTo((rep + 1) % 5),
          verify: ({ context }) => context.matches(),
        },
        stream: {
          label: "reply arrives in 200 chunks (one flush per chunk)",
          throttle: 1,
          async setup(data) {
            const context = chatContext(data)
            await ask(context)
            await step(() => data.chunks.forEach(context.chunk), context.matches)
            await ask(context)
            return { chunks: data.chunks, context }
          },
          reps: 3,
          between: ({ context }) => ask(context),
          run: ({ chunks, context }) =>
            stepped(chunks.length, (index) => context.chunk(chunks[index])),
          verify: ({ context }) => context.matches(),
        },
        type: {
          label: "type 50 characters (one flush per character)",
          throttle: 4,
          async setup(data) {
            const context = chatContext(data)
            for (let length = 1; length <= WARMUP; length += 1)
              await step(() => context.type(question.slice(0, length)), context.matches)
            await step(() => context.type(""), context.matches)
            return { context }
          },
          reps: 5,
          between: ({ context }) => step(() => context.type(""), context.matches),
          run: ({ context }) => stepped(50, (index) => context.type(question.slice(0, index + 1))),
          verify: ({ context }) => context.matches(),
        },
        send20: {
          label: "send 20 messages with a short reply each",
          throttle: 1,
          async setup(data) {
            const context = chatContext(data)
            await ask(context)
            await step(() => data.chunks.forEach(context.chunk), context.matches)
            return { context }
          },
          reps: 3,
          run: ({ context }) =>
            stepped(60, (index) => {
              if (index % 3 === 0) context.type(`${question} ${index}`)
              else if (index % 3 === 1) context.send()
              else context.chunk({ end: true, start: "text", text: "They look fine." })
            }),
          verify: ({ context }) => context.matches(),
        },
      },
    }
  }

  // ------------------------------------------------------------------- form

  function formContext(data) {
    const button = (id) => deepOne(`#${id}`)
    /** What the app must show; the ops change it together with the app. */
    const model = { participants: [], result: "", submitted: false }
    const blank = () => Object.fromEntries(data.fields.map(({ key }) => [key, ""]))
    const reset = (participants) => {
      model.participants = participants
      model.result = ""
      model.submitted = false
    }
    /** Error of a field that is empty or has a valid value (or `invalid`, see `type`). */
    const errorOf = (field, value) => {
      if (value === "") return model.submitted && field.required ? field.requiredMessage : ""
      return field.key === "email" && !/@.+\../.test(value) ? field.invalidMessage : ""
    }
    const errorText = (count) => (count === 1 ? "1 error" : `${count} errors`)

    const controls = (element) => [...element.querySelectorAll(".control")]
    const readValue = (field, element) => {
      if (field.kind === "radio" || field.kind === "checkbox")
        return controls(element).find((control) => control.checked)?.value ?? ""
      return controls(element)[0].value
    }
    const fieldElement = (participant, key) =>
      requireElement(
        deepAll(`.field[data-field="${key}"]`, deepAll(".participant")[participant])[0],
        `field ${key}`,
      )

    const matches = () => {
      const rendered = deepAll(".participant")
      if (rendered.length !== model.participants.length)
        return `expected ${model.participants.length} participants, found ${rendered.length}`
      let errors = 0
      let filled = 0
      let required = 0
      for (let index = 0; index < rendered.length; index += 1) {
        const values = model.participants[index]
        const elements = deepAll(".field", rendered[index])
        const failure = difference(`participant ${index + 1}`, [
          [
            "title",
            deepText(rendered[index].querySelector(".participant-title")).trim(),
            `Participant ${index + 1}`,
          ],
          ["fields", elements.length, data.fields.length],
        ])
        if (failure) return failure
        for (let position = 0; position < elements.length; position += 1) {
          const field = data.fields[position]
          const element = elements[position]
          const error = errorOf(field, values[field.key])
          if (error) errors += 1
          if (field.required) required += 1
          if (field.required && values[field.key] !== "") filled += 1
          const wrong = difference(`participant ${index + 1}, ${field.key}`, [
            ["field", element.dataset.field, field.key],
            ["label", deepText(element.querySelector(".field-label")).trim(), field.label],
            ["value", readValue(field, element), values[field.key]],
            ["error", deepText(element.querySelector(".field-error")).trim(), error],
            ["invalid class", element.classList.contains("field--invalid"), error !== ""],
          ])
          if (wrong) return wrong
        }
      }
      return difference("form", [
        ["progress", textOf(".progress"), `${filled} of ${required} required fields filled`],
        ["error count", textOf(".error-count"), errorText(errors)],
        ["result", textOf(".result"), model.result],
      ])
    }

    return {
      add() {
        model.participants.push(blank())
        button("add").click()
      },
      close() {
        reset([])
        button("close").click()
      },
      fields: data.fields,
      matches,
      open(size) {
        reset(Array.from({ length: size === "small" ? 4 : 40 }, blank))
        button(`open-${size}`).click()
      },
      reset() {
        reset(model.participants.map(blank))
        deepOne(".reset").click()
      },
      samples: data.samples,
      submit() {
        model.submitted = true
        let errors = 0
        let values = 0
        for (const participant of model.participants) {
          for (const field of data.fields) {
            if (errorOf(field, participant[field.key])) errors += 1
            if (participant[field.key] !== "") values += 1
          }
        }
        model.result = errors > 0 ? `Please fix ${errorText(errors)}` : `Sent ${values} values`
        deepOne(".submit").click()
      },
      /** The control(s) of a field, looked up before the measurement. */
      target: (participant, field) => ({
        controls: controls(fieldElement(participant, field.key)),
        field,
        participant,
      }),
      /** One user edit that leaves the field with `value`. */
      enter({ controls: [first, ...others], field, participant }, value) {
        const values = model.participants[participant]
        if (values[field.key] === value) return
        values[field.key] = value
        if (field.kind === "radio")
          [first, ...others].find((control) => control.value === value).click()
        else if (field.kind === "checkbox") first.click()
        else {
          enterValue(first, value)
          first.dispatchEvent(new Event("change", { bubbles: true }))
        }
      },
    }
  }

  function formBench() {
    /** The edits that fill every field of `count` participants with their sample values. */
    const edits = (context, count) =>
      Array.from({ length: count }, (_, participant) =>
        context.fields.map((field) => ({
          target: context.target(participant, field),
          value: context.samples[participant][field.key],
        })),
      ).flat()
    const fill = (context, list) =>
      step(() => {
        for (const { target, value } of list) context.enter(target, value)
      }, context.matches)

    const openOp = (size, fields, reps) => ({
      label: `open a form with ${fields} fields`,
      throttle: 1,
      async setup(data) {
        const context = formContext(data)
        for (let index = 0; index < 3; index += 1) {
          await step(() => context.open(size), context.matches)
          await step(() => context.close(), context.matches)
        }
        return { context }
      },
      reps,
      between: ({ context }) => step(() => context.close(), context.matches),
      run: ({ context }) => context.open(size),
      verify: ({ context }) => context.matches(),
    })

    return {
      ready: () => Boolean(findRoot("#open-small")),
      ops: {
        "open-small": openOp("small", 48, 5),
        "open-large": openOp("large", 480, 3),
        "close-large": {
          label: "close a form with 480 fields",
          throttle: 1,
          async setup(data) {
            const context = formContext(data)
            for (let index = 0; index < 3; index += 1) {
              await step(() => context.open("large"), context.matches)
              await step(() => context.close(), context.matches)
            }
            await step(() => context.open("large"), context.matches)
            return { context }
          },
          reps: 3,
          between: ({ context }) => step(() => context.open("large"), context.matches),
          run: ({ context }) => context.close(),
          verify: ({ context }) => context.matches(),
        },
        type: {
          label: "type an email address into a form with 480 fields",
          throttle: 1,
          async setup(data) {
            const context = formContext(data)
            const email = context.fields.find((field) => field.key === "email")
            await step(() => context.open("large"), context.matches)
            // Warmup with the invalid states in between: the error comes and goes.
            for (let length = 1; length <= 25; length += 1) {
              await step(
                () =>
                  context.enter(context.target(4, email), "warm.up@example.com".slice(0, length)),
                context.matches,
              )
            }
            const targets = [19, 20, 21, 22, 23].map((participant) =>
              context.target(participant, email),
            )
            return { address: "ada.hopper@example.com", context, targets }
          },
          reps: 5,
          run: ({ address, context, targets }, rep) =>
            stepped(address.length, (index) =>
              context.enter(targets[rep], address.slice(0, index + 1)),
            ),
          verify: ({ context }) => context.matches(),
        },
        "fill-small": {
          label: "fill in and submit a form with 48 fields (one flush per field)",
          throttle: 1,
          async setup(data) {
            const context = formContext(data)
            await step(() => context.open("small"), context.matches)
            const list = edits(context, 4)
            for (let index = 0; index < 3; index += 1) {
              await fill(context, list)
              await step(() => context.submit(), context.matches)
              await step(() => context.reset(), context.matches)
            }
            return { context, list }
          },
          reps: 5,
          between: ({ context }) => step(() => context.reset(), context.matches),
          run: ({ context, list }) =>
            stepped(list.length + 1, (index) => {
              if (index === list.length) context.submit()
              else context.enter(list[index].target, list[index].value)
            }),
          verify: ({ context }) => context.matches(),
        },
        "submit-invalid": {
          label: "submit an empty form with 480 fields (320 errors)",
          throttle: 1,
          async setup(data) {
            const context = formContext(data)
            await step(() => context.open("large"), context.matches)
            for (let index = 0; index < 3; index += 1) {
              await step(() => context.submit(), context.matches)
              await step(() => context.reset(), context.matches)
            }
            return { context }
          },
          reps: 5,
          between: ({ context }) => step(() => context.reset(), context.matches),
          run: ({ context }) => context.submit(),
          verify: ({ context }) => context.matches(),
        },
        reset: {
          label: "reset a filled-in form with 480 fields",
          throttle: 1,
          async setup(data) {
            const context = formContext(data)
            await step(() => context.open("large"), context.matches)
            const list = edits(context, 40)
            await fill(context, list)
            await step(() => context.reset(), context.matches)
            await fill(context, list)
            return { context, list }
          },
          reps: 3,
          between: ({ context, list }) => fill(context, list),
          run: ({ context }) => context.reset(),
          verify: ({ context }) => context.matches(),
        },
        add10: {
          label: "add 10 participants to a form with 480 fields",
          throttle: 1,
          async setup(data) {
            const context = formContext(data)
            await step(() => context.open("large"), context.matches)
            for (let index = 0; index < 3; index += 1)
              await step(() => context.add(), context.matches)
            return { context }
          },
          reps: 3,
          run: ({ context }) => stepped(10, () => context.add()),
          verify: ({ context }) => context.matches(),
        },
      },
    }
  }

  // ------------------------------------------------------------------- news

  function newsContext(data) {
    const titles = () => deepAll(".article-title")
    /** The server-rendered nodes: hydration has to keep them. */
    const served = titles()
    const model = { category: "All", count: 100, saved: new Set() }
    const shown = () =>
      data.articles
        .slice(0, model.count)
        .filter(({ category }) => model.category === "All" || category === model.category)
    const visible = () => deepAll(".article").filter((article) => !isHidden(article))
    const content = (element, article, index) =>
      difference(
        `article ${index + 1}`,
        ["title", "meta", "excerpt"].map((part) => [
          part,
          deepText(
            requireElement(element.querySelector(`.article-${part}`), `.article-${part}`),
          ).trim(),
          article[part],
        ]),
      )

    const matches = () => {
      const articles = visible()
      const expected = shown()
      const active = deepAll(".filter").filter(
        (filter) => filter.getAttribute("aria-pressed") === "true",
      )
      const failure = difference("news", [
        ["articles", articles.length, expected.length],
        ["article count", textOf(".article-count"), `${expected.length} articles`],
        ["saved count", textOf(".saved-count"), `${model.saved.size} saved`],
        ["active filters", active.length, 1],
        ["filter", deepText(active[0]).trim(), model.category],
      ])
      if (failure) return failure
      for (let index = 0; index < articles.length; index += 1) {
        const bookmark = requireElement(articles[index].querySelector(".bookmark"), ".bookmark")
        const saved = model.saved.has(expected[index].id)
        const wrong =
          content(articles[index], expected[index], index) ??
          difference(`article ${index + 1}`, [
            ["bookmark", deepText(bookmark).trim(), saved ? "Saved" : "Save"],
            ["pressed", bookmark.getAttribute("aria-pressed"), String(saved)],
          ])
        if (wrong) return wrong
      }
      return null
    }
    return {
      /** Toggles the bookmark of the visible article at `index`. */
      bookmark(index) {
        const { id } = shown()[index]
        if (!model.saved.delete(id)) model.saved.add(id)
        visible()[index].querySelector(".bookmark").click()
      },
      filter(category) {
        model.category = category
        deepAll(".filter")
          .find((filter) => deepText(filter).trim() === category)
          .click()
      },
      hydrate: () => window.dispatchEvent(new Event("bench-hydrate")),
      kept() {
        const now = titles()
        return served.length === 100 && served.every((title, index) => title === now[index])
          ? null
          : "hydration did not keep the server-rendered articles"
      },
      loadMore() {
        model.count += 100
        deepOne("#load-more").click()
      },
      matches,
      /** The server-rendered page has to show the content before any script runs. */
      servedContent() {
        const articles = deepAll(".article")
        if (articles.length !== model.count)
          return `expected ${model.count} served articles, found ${articles.length}`
        return articles
          .map((article, index) => content(article, data.articles[index], index))
          .find(Boolean)
      },
    }
  }

  function newsBench() {
    async function hydrated(data) {
      const context = newsContext(data)
      await step(
        () => context.hydrate(),
        () => context.kept() ?? context.matches(),
      )
      return context
    }
    return {
      ready: () => document.documentElement.dataset.benchReady === "true",
      ops: {
        hydrate: {
          label: "hydrate a page with 100 articles, then save one",
          throttle: 1,
          async setup(data) {
            const context = newsContext(data)
            const failure = context.servedContent()
            if (failure) throw new Error(`benchmark setup check failed: ${failure}`)
            return { context }
          },
          async run(state) {
            state.context.hydrate()
            // Nested components may hydrate one microtask after the other.
            for (let index = 0; index < 5; index += 1) await drain()
            state.context.bookmark(49)
            await drain()
          },
          verify: ({ context }) => context.kept() ?? context.matches(),
        },
        bookmark: {
          label: "save an article",
          throttle: 4,
          async setup(data) {
            const context = await hydrated(data)
            for (let index = 0; index < WARMUP; index += 1)
              await step(() => context.bookmark(index), context.matches)
            return { context }
          },
          reps: 10,
          run: ({ context }, rep) => context.bookmark(20 + rep),
          verify: ({ context }) => context.matches(),
        },
        filter: {
          label: "filter 100 articles by category and back",
          throttle: 1,
          async setup(data) {
            const context = await hydrated(data)
            for (const category of ["Science", "All", "Sports", "All"])
              await step(() => context.filter(category), context.matches)
            return { context }
          },
          reps: 6,
          run: ({ context }, rep) =>
            context.filter(["Business", "All", "Culture", "All", "Science", "All"][rep]),
          verify: ({ context }) => context.matches(),
        },
        "load-more": {
          label: "show 100 more articles",
          throttle: 1,
          async setup(data) {
            const context = await hydrated(data)
            for (let index = 0; index < 2; index += 1)
              await step(() => context.loadMore(), context.matches)
            return { context }
          },
          reps: 3,
          run: ({ context }) => context.loadMore(),
          verify: ({ context }) => context.matches(),
        },
      },
    }
  }

  // ----------------------------------------------------------------- public

  const benches = {
    table: tableBench(),
    "table-components": tableBench(),
    todomvc: todoBench(),
    components: componentsBench(),
    bindings: bindingsBench(),
    "virtual-list": virtualListBench(),
    form: formBench(),
    chat: chatBench(),
    news: newsBench(),
    dbmon: dbmonBench(),
  }

  function operation(bench, op) {
    const definition = benches[bench]?.ops[op]
    if (!definition) throw new Error(`unknown benchmark operation ${bench}/${op}`)
    return definition
  }

  let prepared = null

  target.__naosBench = {
    benches,
    ready: (bench) => Boolean(benches[bench]?.ready()),
    /**
     * Warmup + state preparation; everything up to the measured interaction.
     * `data` is the expected output of shared/data.js (see `expectedData` in
     * run.mjs), for the rows and cards indexed by id - 1.
     */
    async setup(bench, op, data) {
      const definition = operation(bench, op)
      const state = await definition.setup(data)
      prepared = { definition, state }
    },
    /**
     * The measured interaction(s). Call exactly once after `setup`.
     *
     * Short operations declare `reps`: the interaction is then measured that
     * many times back to back in this page (with an optional unmeasured
     * `between` step that restores the precondition) and the sample is the
     * median repetition. That cuts per-sample noise at almost no cost, since
     * a sample is dominated by page load and warmup, not by the measurement.
     */
    async measure() {
      if (!prepared) throw new Error("measure() called before setup()")
      const { definition, state } = prepared
      prepared = null
      // The runner has just forced a GC and may have switched CPU throttling on.
      await settle()
      const reps = definition.reps ?? 1
      const timings = []
      for (let rep = 0; rep < reps; rep += 1) {
        if (rep > 0) {
          if (definition.between) await definition.between(state, rep)
          await afterFrame()
        }
        timings.push(
          await timeOperation(
            () => definition.run(state, rep),
            () => definition.verify(state, rep),
          ),
        )
      }
      // Median repetition by `total` (mean of the two middle ones when even),
      // so script and frame stay a consistent decomposition of total.
      const sorted = timings.slice().sort((a, b) => a.total - b.total)
      const middle = [sorted[Math.floor((reps - 1) / 2)], sorted[Math.ceil((reps - 1) / 2)]]
      const average = (key) => (middle[0][key] + middle[1][key]) / 2
      return {
        frame: average("frame"),
        frames: Math.max(...timings.map((timing) => timing.frames)),
        reps,
        script: average("script"),
        total: average("total"),
      }
    },
  }
}
