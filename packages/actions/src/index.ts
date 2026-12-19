import { registerFormStatus } from "./form-status.js"

export { bindFormStatus, getFormStatus, type NaosFormStatus } from "./form-status.js"

/** Third reducer argument. `signal` aborts on `reset()` or `dispose()`. */
export type NaosActionContext = {
  readonly signal: AbortSignal
}

/** Computes the next state from the previous state and a submitted payload. */
export type NaosActionReducer<State, Payload> = (
  previousState: State,
  payload: Payload,
  context: NaosActionContext,
) => State | Promise<State>

/** Options for {@link action} and {@link formAction}. */
export type NaosActionOptions<State> = {
  /** Called after every settled submission with the resulting state or error. */
  onSettled?(result: { readonly error?: unknown; readonly state: State }): void
}

/** Action state delivered to {@link bindAction} listeners. */
export type NaosActionSnapshot<State> = {
  readonly data: State
  readonly error: unknown
  readonly pending: boolean
  readonly state: State
}

/** Handle returned by {@link action}. */
export type NaosAction<State, Payload = void> = {
  /** Latest committed state (initial state until a submission succeeds). */
  state(): State
  /** Alias for `state()`; mirrors the resource `data` naming. */
  data(): State
  /** Whether a submission is currently running or queued. */
  pending(): boolean
  /** Error thrown by the most recent settled submission, or `undefined`. */
  error(): unknown
  /**
   * Runs the reducer with the payload. Submissions execute sequentially: a
   * submit during a running submission queues behind it and receives the
   * committed state of its predecessor. Rejections settle the returned
   * promise and are also reported through `error()`.
   */
  submit(payload: Payload): Promise<State>
  /** Aborts in-flight work, clears the queue, and restores the initial state. */
  reset(): void
  /** Subscribes to snapshot changes; returns the unsubscribe callback. */
  subscribe(listener: () => void): () => void
  /** Permanently aborts in-flight work and detaches all subscribers. */
  dispose(): void
}

/** Handle returned by {@link formAction}: an action that takes `FormData` and can enhance a form. */
export type NaosFormAction<State> = NaosAction<State, FormData> & {
  /**
   * Enhances a native form: submissions that pass native constraint
   * validation are prevented and routed through the action with
   * `new FormData(form, submitter)`. Submissions whose effective method is
   * `dialog` (`<form method="dialog">` or a `formmethod="dialog"` submitter)
   * are left to the browser so the dialog closes. A submitter's `formaction`
   * and `formtarget` are ignored: every other accepted submission runs this
   * action. Returns the cleanup callback.
   */
  enhance(form: HTMLFormElement): () => void
}

const FORM_ACTION_BRAND = Symbol.for("naos.form.action")

class ActionRuntime<State, Payload> {
  #abortController: AbortController | null = null
  #data: State
  #disposed = false
  #error: unknown = undefined
  #initialState: State
  #listeners = new Set<() => void>()
  #options: NaosActionOptions<State>
  #pendingCount = 0
  #queue: Promise<unknown> = Promise.resolve()
  #reducer: NaosActionReducer<State, Payload>
  #resetGeneration = 0

  constructor(
    reducer: NaosActionReducer<State, Payload>,
    initialState: State,
    options: NaosActionOptions<State>,
  ) {
    this.#reducer = reducer
    this.#initialState = initialState
    this.#data = initialState
    this.#options = options
  }

  state(): State {
    return this.#data
  }

  pending(): boolean {
    return this.#pendingCount > 0
  }

  error(): unknown {
    return this.#error
  }

  submit(payload: Payload): Promise<State> {
    if (this.#disposed) {
      return Promise.reject(new Error("Cannot submit to a disposed action."))
    }
    const generation = this.#resetGeneration
    const run = this.#queue.then(async () => {
      if (this.#disposed || generation !== this.#resetGeneration) {
        throw new DOMException("The action submission was aborted.", "AbortError")
      }
      const controller = new AbortController()
      this.#abortController = controller
      // Reported after the submission settled, outside its try: a throwing
      // onSettled must neither reject a committed submission nor run twice.
      let settled: { readonly error?: unknown; readonly state: State } | undefined
      try {
        const nextState = await this.#reducer(this.#data, payload, {
          signal: controller.signal,
        })
        if (controller.signal.aborted) {
          throw new DOMException("The action submission was aborted.", "AbortError")
        }
        this.#data = nextState
        this.#error = undefined
        settled = { state: nextState }
        return nextState
      } catch (error) {
        if (!this.#disposed && generation === this.#resetGeneration) {
          this.#error = error
          settled = { error, state: this.#data }
        }
        throw error
      } finally {
        if (this.#abortController === controller) {
          this.#abortController = null
        }
        // reset() and dispose() already zeroed the pending count for stale
        // generations; decrementing again would underflow and re-notify
        // spuriously.
        if (generation === this.#resetGeneration && !this.#disposed) {
          this.#pendingCount -= 1
          this.#notify()
        }
        // After the pending notification, so onSettled sees pending() of the
        // remaining work and a submit it starts notifies in order.
        const onSettled = this.#options.onSettled
        const result = settled
        if (onSettled && result) callIsolated(() => onSettled(result))
      }
    })
    // Sequential execution: the queue advances regardless of the outcome.
    // Queue the submission before notifying, so a submit from a listener
    // queues behind this one.
    this.#queue = run.catch(() => {})
    this.#pendingCount += 1
    this.#notify()
    return run
  }

  reset(): void {
    this.#resetGeneration += 1
    this.#abortController?.abort()
    this.#abortController = null
    this.#queue = Promise.resolve()
    this.#data = this.#initialState
    this.#error = undefined
    // Aborted submissions belong to a stale generation and no longer report
    // through their finally blocks, so the single reset notification already
    // carries the consistent { pending: false, state: initialState } snapshot.
    this.#pendingCount = 0
    this.#notify()
  }

  subscribe(listener: () => void): () => void {
    if (this.#disposed) return () => {}
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#abortController?.abort()
    this.#abortController = null
    // Queued and running submissions are aborted and never settle as
    // pending work again.
    this.#pendingCount = 0
    this.#listeners.clear()
  }

  // A listener's error belongs to that listener, not to the submission that
  // triggered it: it must not leave pending() stuck or reject a committed
  // submission, nor skip the remaining listeners.
  #notify(): void {
    for (const listener of this.#listeners) {
      callIsolated(listener)
    }
  }
}

function callIsolated(callback: () => void): void {
  try {
    callback()
  } catch (error) {
    reportCallbackError(error)
  }
}

// Deferred, so neither the error nor a misbehaving reporter can interrupt the
// caller.
function reportCallbackError(error: unknown): void {
  queueMicrotask(() => {
    const report = (globalThis as { reportError?: (error: unknown) => void }).reportError
    if (typeof report === "function") {
      report(error)
      return
    }
    throw error
  })
}

/**
 * Create an action: a reducer that runs submissions one at a time, with
 * pending and error state and abort on reset.
 *
 * @example
 * ```ts
 * const counter = action(async (count: number, step: number) => count + step, 0)
 * await counter.submit(2)
 * counter.state() // 2
 * ```
 */
export function action<State, Payload = void>(
  reducer: NaosActionReducer<State, Payload>,
  initialState: State,
  options: NaosActionOptions<State> = {},
): NaosAction<State, Payload> {
  const runtime = new ActionRuntime(reducer, initialState, options)
  return {
    data: () => runtime.state(),
    dispose: () => runtime.dispose(),
    error: () => runtime.error(),
    pending: () => runtime.pending(),
    reset: () => runtime.reset(),
    state: () => runtime.state(),
    submit: (payload) => runtime.submit(payload),
    subscribe: (listener) => runtime.subscribe(listener),
  }
}

/**
 * Create an action whose payload is `FormData`. `enhance(form)` routes the
 * form's valid submissions through it and exposes its pending status to
 * {@link getFormStatus} and {@link bindFormStatus}.
 *
 * @example
 * ```ts
 * const save = formAction(async (_state, formData: FormData) => saveProfile(formData), null)
 * const cleanup = save.enhance(form)
 * ```
 */
export function formAction<State>(
  reducer: NaosActionReducer<State, FormData>,
  initialState: State,
  options: NaosActionOptions<State> = {},
): NaosFormAction<State> {
  const base = action<State, FormData>(reducer, initialState, options)
  const cleanups = new Set<() => void>()
  let disposed = false
  const enhanced: NaosFormAction<State> = {
    ...base,
    dispose: () => {
      if (disposed) return
      disposed = true
      for (const cleanup of cleanups) cleanup()
      base.dispose()
    },
    enhance: (form) => {
      if (disposed) return () => {}
      const onSubmit = (event: Event) => {
        if (event.defaultPrevented) return
        const submitter =
          typeof SubmitEvent !== "undefined" &&
          event instanceof SubmitEvent &&
          event.submitter instanceof HTMLElement
            ? event.submitter
            : undefined
        // A dialog submission closes the surrounding <dialog> and never
        // navigates; leave it to the browser instead of running the action.
        if (submissionMethod(form, submitter) === "dialog") return
        if (
          !form.noValidate &&
          !submitter?.hasAttribute("formnovalidate") &&
          !form.checkValidity()
        ) {
          return
        }
        let formData: FormData
        try {
          formData = submitter ? new FormData(form, submitter) : new FormData(form)
        } catch {
          formData = new FormData(form)
        }
        event.preventDefault()
        // Submission failures are reported through error(); the listener
        // must not produce unhandled rejections.
        void enhanced.submit(formData).catch(() => {})
      }
      form.addEventListener("submit", onSubmit)
      const unregisterStatus = registerFormStatus(form, base)
      const cleanup = () => {
        form.removeEventListener("submit", onSubmit)
        cleanups.delete(cleanup)
        unregisterStatus()
      }
      if (disposed) cleanup()
      else cleanups.add(cleanup)
      return cleanup
    },
  }
  Object.defineProperty(enhanced, FORM_ACTION_BRAND, { value: true })
  return enhanced
}

/**
 * The submission method the browser applies: the submitter's `formmethod`
 * when present, otherwise the form's `method`. Read from the attributes so
 * DOM implementations without full `formMethod` reflection agree.
 */
function submissionMethod(form: HTMLFormElement, submitter: HTMLElement | undefined): string {
  // A control named "getAttribute" shadows the form's method, so call the
  // Element method directly.
  const method =
    submitter?.getAttribute("formmethod") ??
    Element.prototype.getAttribute.call(form, "method") ??
    "get"
  // Enumerated attribute keywords match ASCII case-insensitively, untrimmed.
  return method.toLowerCase()
}

/**
 * Whether a value is a Naos form action (brand-checked via
 * `Symbol.for("naos.form.action")`, so compiled components can detect
 * actions without importing this package).
 */
export function isNaosFormAction(value: unknown): value is NaosFormAction<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<PropertyKey, unknown>)[FORM_ACTION_BRAND] === true
  )
}

/** Listener passed to {@link bindAction}. */
export type NaosActionBinding<State> = (snapshot: NaosActionSnapshot<State>) => void

/**
 * Subscribes to an action, delivers the current snapshot immediately, and
 * returns the unsubscribe cleanup. Inside a Naos `effect()` this follows the
 * element's connect/disconnect lifecycle automatically.
 */
export function bindAction<State, Payload>(
  actionObject: NaosAction<State, Payload>,
  onChange: NaosActionBinding<State>,
): () => void {
  const notify = () =>
    onChange({
      data: actionObject.data(),
      error: actionObject.error(),
      pending: actionObject.pending(),
      state: actionObject.state(),
    })
  const unsubscribe = actionObject.subscribe(notify)
  notify()
  return () => unsubscribe()
}
