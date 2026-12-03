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
   * `run` may be async as long as it only awaits microtasks (`drain()`); it
   * then still completes inside the same microtask checkpoint.
   */
  function timeOperation(run, verify) {
    return new Promise((resolve, reject) => {
      let start = 0
      let scriptEnd = 0
      let completed = true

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
        const channel = new MessageChannel()
        channel.port1.onmessage = async () => {
          let frameEnd = now()
          channel.port1.close()
          try {
            if (!completed)
              throw new Error("operation did not finish within the microtask checkpoint")
            let frames = 1
            let failure = verify()
            // Frameworks that render in a later task or frame: keep waiting
            // until the DOM reaches the expected state and charge the wall
            // clock up to that frame. Naos and vanilla never take this path.
            while (failure && now() - start < SETTLE_TIMEOUT_MS) {
              await afterFrame()
              frameEnd = now()
              frames += 1
              failure = verify()
            }
            if (failure) throw new Error(`verification failed: ${failure}`)
            resolve({
              frame: frameEnd - scriptEnd,
              frames,
              script: scriptEnd - start,
              total: frameEnd - start,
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

  function expect(condition, message) {
    if (!condition) throw new Error(`benchmark setup check failed: ${message}`)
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

  function tableContext() {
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
    const firstId = (expected) => () => {
      const all = rows()
      if (all.length !== 1000) return `expected 1000 rows, found ${all.length}`
      const actual = id(all[0])
      return actual === String(expected)
        ? null
        : `expected first row id ${expected}, found ${actual}`
    }
    return { button, count, firstId, id, label, removeLink, root, rows, selectLink }
  }

  async function tableWarmupCreateClear(context) {
    for (let index = 0; index < WARMUP; index += 1) {
      await step(() => context.button("run").click(), context.firstId(index * 1000 + 1))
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
          async setup() {
            const context = tableContext()
            await tableWarmupCreateClear(context)
            return { context, target: context.button("run") }
          },
          run: (state) => state.target.click(),
          verify({ context }) {
            const rows = context.rows()
            if (rows.length !== 1000) return `expected 1000 rows, found ${rows.length}`
            if (context.id(rows[0]) !== String(WARMUP * 1000 + 1)) return "wrong first row id"
            if (context.id(rows[999]) !== String((WARMUP + 1) * 1000)) return "wrong last row id"
            if (!context.label(rows[999])) return "last row has no label"
            return null
          },
        },
        replace1k: {
          label: "replace all 1,000 rows",
          throttle: 1,
          async setup() {
            const context = tableContext()
            for (let index = 0; index < WARMUP; index += 1) {
              await step(() => context.button("run").click(), context.firstId(index * 1000 + 1))
            }
            return { context, target: context.button("run") }
          },
          run: (state) => state.target.click(),
          verify({ context }) {
            const rows = context.rows()
            if (rows.length !== 1000) return `expected 1000 rows, found ${rows.length}`
            if (context.id(rows[0]) !== String(WARMUP * 1000 + 1)) return "wrong first row id"
            if (context.id(rows[999]) !== String((WARMUP + 1) * 1000)) return "wrong last row id"
            return null
          },
        },
        update10th: {
          label: "update every 10th row of 1,000",
          throttle: 4,
          async setup() {
            const context = tableContext()
            await step(() => context.button("run").click(), context.count(1000))
            for (let index = 0; index < 3; index += 1) {
              const suffix = " !!!".repeat(index + 1)
              await step(
                () => context.button("update").click(),
                () =>
                  context.label(context.rows()[990]).endsWith(suffix)
                    ? null
                    : "row 991 not updated",
              )
            }
            return {
              context,
              target: context.button("update"),
              untouched: context.label(context.rows()[1]),
            }
          },
          reps: 5,
          run: (state) => state.target.click(),
          verify({ context, untouched }, rep) {
            const rows = context.rows()
            const suffix = " !!!".repeat(4 + rep)
            if (rows.length !== 1000) return `expected 1000 rows, found ${rows.length}`
            if (!context.label(rows[990]).endsWith(suffix)) return "row 991 not updated"
            if (!context.label(rows[0]).endsWith(suffix)) return "row 1 not updated"
            if (context.label(rows[1]) !== untouched) return "row 2 must not change"
            return null
          },
        },
        select: {
          label: "select row (highlight)",
          throttle: 4,
          async setup() {
            const context = tableContext()
            await step(() => context.button("run").click(), context.count(1000))
            for (const index of [9, 8, 7, 6, 4]) {
              await step(
                () => context.selectLink(context.rows()[index]).click(),
                () =>
                  context.rows()[index].classList.contains("danger") ? null : "row not selected",
              )
            }
            const rows = context.rows()
            // Repetition n selects row n + 2 (rows 2..11).
            const targets = Array.from({ length: 10 }, (_, rep) =>
              context.selectLink(rows[rep + 1]),
            )
            return { context, targets }
          },
          reps: 10,
          run: (state, rep) => state.targets[rep].click(),
          verify({ context }, rep) {
            const rows = context.rows()
            if (!rows[rep + 1].classList.contains("danger")) return `row ${rep + 2} is not selected`
            const selected = context.root.querySelectorAll("tbody tr.danger").length
            return selected === 1 ? null : `expected exactly one selected row, found ${selected}`
          },
        },
        swap: {
          label: "swap rows 2 and 999",
          throttle: 4,
          async setup() {
            const context = tableContext()
            await step(() => context.button("run").click(), context.count(1000))
            for (let index = 0; index <= WARMUP; index += 1) {
              const expected = index % 2 === 0 ? "2" : "999"
              await step(
                () => context.button("swaprows").click(),
                () => (context.id(context.rows()[998]) === expected ? null : "rows not swapped"),
              )
            }
            return { context, target: context.button("swaprows") }
          },
          reps: 6,
          run: (state) => state.target.click(),
          verify({ context }, rep) {
            const rows = context.rows()
            const [second, secondToLast] = rep % 2 === 0 ? ["999", "2"] : ["2", "999"]
            if (rows.length !== 1000) return `expected 1000 rows, found ${rows.length}`
            if (context.id(rows[1]) !== second)
              return `row 2 should have id ${second}, has ${context.id(rows[1])}`
            if (context.id(rows[998]) !== secondToLast)
              return `row 999 should have id ${secondToLast}, has ${context.id(rows[998])}`
            if (context.id(rows[2]) !== "3") return "row 3 must not move"
            return null
          },
        },
        remove: {
          label: "remove one row",
          throttle: 2,
          async setup() {
            const context = tableContext()
            await step(() => context.button("run").click(), context.count(1000))
            const skip = 4
            for (let index = 0; index < WARMUP; index += 1) {
              const position = WARMUP - index + skip
              await step(
                () => context.removeLink(context.rows()[position - 1]).click(),
                context.count(1000 - index - 1),
              )
            }
            await step(
              () => context.removeLink(context.rows()[skip + 1]).click(),
              context.count(1000 - WARMUP - 1),
            )
            expect(
              context.id(context.rows()[skip]) === String(skip + WARMUP + 1),
              "unexpected row after warmup",
            )
            return { context, skip, target: context.removeLink(context.rows()[skip - 1]) }
          },
          reps: 5,
          // Every repetition removes the row that is currently the 4th.
          between(state) {
            state.target = state.context.removeLink(state.context.rows()[state.skip - 1])
          },
          run: (state) => state.target.click(),
          verify({ context, skip }, rep) {
            const rows = context.rows()
            const count = 1000 - WARMUP - 2 - rep
            if (rows.length !== count) return `expected ${count} rows, found ${rows.length}`
            // Ids 5..9 and 11 were removed during warmup.
            const expected = String(rep === 0 ? skip + WARMUP + 1 : skip + WARMUP + 2 + rep)
            if (context.id(rows[skip - 1]) !== expected)
              return `row ${skip} should have id ${expected}`
            if (context.id(rows[skip - 2]) !== String(skip - 1))
              return "row before the removed one changed"
            return null
          },
        },
        create10k: {
          label: "create 10,000 rows",
          throttle: 1,
          async setup() {
            const context = tableContext()
            await tableWarmupCreateClear(context)
            return { context, target: context.button("runlots") }
          },
          run: (state) => state.target.click(),
          verify({ context }) {
            const rows = context.rows()
            if (rows.length !== 10000) return `expected 10000 rows, found ${rows.length}`
            if (context.id(rows[9999]) !== String(WARMUP * 1000 + 10000)) return "wrong last row id"
            if (!context.label(rows[9999])) return "last row has no label"
            return null
          },
        },
        append1k: {
          label: "append 1,000 rows to 1,000",
          throttle: 1,
          async setup() {
            const context = tableContext()
            await tableWarmupCreateClear(context)
            await step(() => context.button("run").click(), context.count(1000))
            return { context, target: context.button("add") }
          },
          run: (state) => state.target.click(),
          verify({ context }) {
            const rows = context.rows()
            if (rows.length !== 2000) return `expected 2000 rows, found ${rows.length}`
            if (context.id(rows[0]) !== String(WARMUP * 1000 + 1)) return "first row changed"
            if (context.id(rows[1999]) !== String((WARMUP + 2) * 1000)) return "wrong last row id"
            return null
          },
        },
        clear1k: {
          label: "clear 1,000 rows",
          throttle: 4,
          async setup() {
            const context = tableContext()
            await tableWarmupCreateClear(context)
            await step(() => context.button("run").click(), context.count(1000))
            return { context, target: context.button("clear") }
          },
          reps: 3,
          between: ({ context }) => step(() => context.button("run").click(), context.count(1000)),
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
    const items = () => [...root.querySelectorAll(".todo-list li")].filter((item) => !item.hidden)
    const toggle = (item) => requireElement(deepFirst(item, ".toggle"), ".toggle checkbox")
    const destroy = (item) => requireElement(deepFirst(item, ".destroy"), ".destroy button")
    const title = (item) => deepText(requireElement(deepFirst(item, "label"), "todo label")).trim()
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
    const state = (expectedCount, expectedCompleted) => () => {
      const all = items()
      if (all.length !== expectedCount)
        return `expected ${expectedCount} todos, found ${all.length}`
      let completed = 0
      for (const item of all) {
        const done = item.classList.contains("completed")
        if (toggle(item).checked !== done)
          return "checkbox state does not match the completed class"
        if (done) completed += 1
      }
      if (expectedCompleted !== undefined && completed !== expectedCompleted) {
        return `expected ${expectedCompleted} completed todos, found ${completed}`
      }
      return null
    }
    return { add, destroy, filterLink, input, items, remaining, root, state, title, toggle }
  }

  const todoText = (index) => `Something to do ${index}`

  /** Exercises add/toggle/delete on a handful of items so the hot paths are compiled. */
  async function todoWarmup(context) {
    for (let round = 0; round < 2; round += 1) {
      for (let index = 0; index < WARMUP; index += 1) {
        await step(() => context.add(`warmup ${index}`), context.state(index + 1, 0))
      }
      let done = 0
      for (const item of context.items()) {
        done += 1
        await step(() => context.toggle(item).click(), context.state(WARMUP, done))
      }
      const items = context.items()
      for (let index = items.length - 1; index >= 0; index -= 1) {
        await step(() => context.destroy(items[index]).click(), context.state(index))
      }
    }
  }

  async function todoFill(context, completeEveryOther) {
    await step(
      () => {
        for (let index = 0; index < TODO_COUNT; index += 1) context.add(todoText(index))
      },
      context.state(TODO_COUNT, 0),
    )
    if (completeEveryOther) {
      await step(
        () => {
          const items = context.items()
          for (let index = 0; index < items.length; index += 2) context.toggle(items[index]).click()
        },
        context.state(TODO_COUNT, TODO_COUNT / 2),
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
      context.state(TODO_COUNT, TODO_COUNT),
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
        return { context }
      },
      reps: 3,
      between: ({ context }) =>
        step(() => {
          const items = context.items()
          for (let index = items.length - 1; index >= 0; index -= 1) {
            context.destroy(items[index]).click()
          }
        }, context.state(0)),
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
      verify({ context }) {
        const failure = context.state(TODO_COUNT, 0)()
        if (failure) return failure
        const items = context.items()
        if (context.title(items[0]) !== todoText(0)) return "wrong first todo title"
        if (context.title(items[TODO_COUNT - 1]) !== todoText(TODO_COUNT - 1))
          return "wrong last todo title"
        if (!context.remaining().startsWith(`${TODO_COUNT} items left`)) {
          return `unexpected counter "${context.remaining()}"`
        }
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
        return { context, targets: context.items().map((item) => context.toggle(item)) }
      },
      reps: 3,
      // Un-complete everything again; the checkboxes stay the same nodes.
      between: ({ context, targets }) =>
        step(
          () => {
            for (const target of targets) target.click()
          },
          context.state(TODO_COUNT, 0),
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
      verify({ context }) {
        const failure = context.state(TODO_COUNT, TODO_COUNT)()
        if (failure) return failure
        return context.remaining().startsWith("0 items left")
          ? null
          : `unexpected counter "${context.remaining()}"`
      },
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
      verify: ({ context }) => context.state(0)(),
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
            const target = requireElement(
              context.root.querySelector(".toggle-all"),
              ".toggle-all checkbox",
            )
            await step(() => target.click(), context.state(TODO_COUNT, TODO_COUNT))
            await step(() => target.click(), context.state(TODO_COUNT, 0))
            return { context, target }
          },
          reps: 6,
          // Alternates between completing and un-completing all todos.
          run: (state) => state.target.click(),
          verify: ({ context }, rep) => context.state(TODO_COUNT, rep % 2 === 0 ? TODO_COUNT : 0)(),
        },
        "filter-cycle": {
          label: "filter Active -> Completed -> All (one flush per interaction)",
          throttle: 4,
          async setup() {
            const context = todoContext()
            await todoWarmup(context)
            await todoFill(context, true)
            const targets = [1, 2, 0].map((index) => context.filterLink(index))
            // Dry run with a frame per interaction: checks every intermediate state.
            await step(() => targets[0].click(), context.state(TODO_COUNT / 2, 0))
            await step(() => targets[1].click(), context.state(TODO_COUNT / 2, TODO_COUNT / 2))
            await step(() => targets[2].click(), context.state(TODO_COUNT, TODO_COUNT / 2))
            return { context, targets }
          },
          reps: 5,
          async run({ targets }) {
            for (let index = 0; index < targets.length; index += 1) {
              targets[index].click()
              await drain()
            }
          },
          verify({ context, targets }) {
            const failure = context.state(TODO_COUNT, TODO_COUNT / 2)()
            if (failure) return failure
            return targets[2].classList.contains("selected") ? null : "All filter is not selected"
          },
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
            return { context, target }
          },
          reps: 3,
          // Top up to 100 todos again and complete the 50 new ones.
          async between({ context }) {
            await step(
              () => {
                for (let index = 0; index < TODO_COUNT / 2; index += 1) {
                  context.add(todoText(TODO_COUNT + index))
                }
              },
              context.state(TODO_COUNT, 0),
            )
            await step(
              () => {
                const items = context.items()
                for (let index = TODO_COUNT / 2; index < TODO_COUNT; index += 1) {
                  context.toggle(items[index]).click()
                }
              },
              context.state(TODO_COUNT, TODO_COUNT / 2),
            )
          },
          run: (state) => state.target.click(),
          verify({ context }) {
            const failure = context.state(TODO_COUNT / 2, 0)()
            if (failure) return failure
            return context.title(context.items()[0]) === todoText(1) ? null : "wrong todo survived"
          },
        },
      },
    }
  }

  // ------------------------------------------------------------- components

  function componentsContext() {
    const root = requireElement(findRoot("#mount1k"), "#mount1k button")
    const button = (id) => requireElement(root.querySelector(`#${id}`), `#${id} button`)
    const items = () => root.querySelectorAll("[data-bench-item]")
    const part = (item, selector) =>
      requireElement(deepFirst(item, selector), `${selector} in component`)
    const value = (item) => Number(deepText(part(item, ".value")).trim())
    const label = (item) => deepText(part(item, ".label")).trim()
    const active = (item) => part(item, ".card").classList.contains("card--active")
    const count = (expected) => () => {
      const actual = items().length
      return actual === expected ? null : `expected ${expected} components, found ${actual}`
    }
    return { active, button, count, items, label, part, root, value }
  }

  async function componentsWarmup(context) {
    for (let index = 0; index < WARMUP; index += 1) {
      await step(() => context.button("mount1k").click(), context.count(1000))
      await step(() => context.button("unmount").click(), context.count(0))
    }
  }

  function componentsMountOp(buttonId, total) {
    return {
      label: `mount ${total.toLocaleString("en-US")} stateful components`,
      throttle: 1,
      async setup() {
        const context = componentsContext()
        await componentsWarmup(context)
        return { context, target: context.button(buttonId) }
      },
      run: (state) => state.target.click(),
      verify({ context }) {
        const items = context.items()
        if (items.length !== total) return `expected ${total} components, found ${items.length}`
        for (const item of [items[0], items[total - 1]]) {
          if (!context.label(item)) return "component rendered no label"
          if (!Number.isFinite(context.value(item))) return "component rendered no value"
        }
        if (!context.active(items[0]) || context.active(items[1])) return "active class not applied"
        return null
      },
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
          async setup() {
            const context = componentsContext()
            await step(() => context.button("mount1k").click(), context.count(1000))
            const items = context.items()
            const before = [context.value(items[0]), context.value(items[999])]
            for (let index = 0; index < 3; index += 1) {
              await step(
                () => context.button("updateprops").click(),
                () =>
                  context.value(context.items()[0]) === before[0] + index + 1
                    ? null
                    : "props not updated",
              )
            }
            return {
              before,
              context,
              target: context.button("updateprops"),
              wasActive: context.active(items[0]),
            }
          },
          reps: 3,
          run: (state) => state.target.click(),
          verify({ before, context, wasActive }, rep) {
            const items = context.items()
            if (items.length !== 1000) return `expected 1000 components, found ${items.length}`
            if (context.value(items[0]) !== before[0] + 4 + rep)
              return "first component value not updated"
            if (context.value(items[999]) !== before[1] + 4 + rep)
              return "last component value not updated"
            if (context.active(items[0]) !== (rep % 2 === 0 ? !wasActive : wasActive))
              return "active prop not toggled"
            return null
          },
        },
        "update-state": {
          label: "update internal state of each of 1,000 components (click each)",
          throttle: 4,
          async setup() {
            const context = componentsContext()
            await step(() => context.button("mount1k").click(), context.count(1000))
            const items = context.items()
            const targets = [...items].map((item) => context.part(item, ".inc"))
            const before = [context.value(items[0]), context.value(items[999])]
            for (let round = 0; round < 3; round += 1) {
              await step(
                () => {
                  for (let index = 0; index < targets.length; index += 1) targets[index].click()
                },
                () =>
                  context.value(items[999]) === before[1] + round + 1 ? null : "state not updated",
              )
            }
            return { before, context, targets }
          },
          reps: 3,
          run({ targets }) {
            for (let index = 0; index < targets.length; index += 1) targets[index].click()
          },
          verify({ before, context }, rep) {
            const items = context.items()
            if (context.value(items[0]) !== before[0] + 4 + rep)
              return "first component state not updated"
            if (context.value(items[999]) !== before[1] + 4 + rep)
              return "last component state not updated"
            return null
          },
        },
        unmount1k: {
          label: "unmount 1,000 components",
          throttle: 4,
          async setup() {
            const context = componentsContext()
            await componentsWarmup(context)
            await step(() => context.button("mount1k").click(), context.count(1000))
            return { context, target: context.button("unmount") }
          },
          reps: 3,
          between: ({ context }) =>
            step(() => context.button("mount1k").click(), context.count(1000)),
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
    const check = (ticks) => () => {
      const all = cells()
      if (all.length < 100) return `expected at least 100 cells, found ${all.length}`
      for (const index of [0, 1, BINDING_SOURCES - 1, BINDING_SOURCES, all.length - 1]) {
        const cell = all[index]
        const value = expected(ticks, index)
        if (deepText(cell).trim() !== String(value)) return `cell ${index}: text is not ${value}`
        if (cell.getAttribute("data-value") !== String(value))
          return `cell ${index}: data-value is not ${value}`
        if (!cell.classList.contains(value % 2 === 0 ? "even" : "odd"))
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

  // ----------------------------------------------------------------- public

  const benches = {
    table: tableBench(),
    "table-components": tableBench(),
    todomvc: todoBench(),
    components: componentsBench(),
    bindings: bindingsBench(),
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
    /** Warmup + state preparation; everything up to the measured interaction. */
    async setup(bench, op) {
      const definition = operation(bench, op)
      const state = await definition.setup()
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
