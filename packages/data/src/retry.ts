import type { NaosResourceRetryOptions } from "./index.js"

const maxBackoff = 30_000
const maxTimeout = 2_147_483_647

/**
 * Runs `attempt` and retries it after failures, as `retry` asks. Shared by
 * fetch, paginated and paged-window resources.
 *
 * `attempts` that isn't a non-negative number counts as `0`; `Infinity`
 * retries until the signal aborts. Unbounded retries never spin: without a
 * `delay` they back off exponentially (1 s, 2 s, 4 s … up to 30 s), and every
 * wait yields to the event loop even when the delay is `0`.
 */
export async function runWithRetry<Result>(
  attempt: () => Result | Promise<Result>,
  signal: AbortSignal,
  retry: NaosResourceRetryOptions | undefined,
  abortMessage: string,
): Promise<Result> {
  const attempts = retryAttempts(retry?.attempts)
  const unbounded = !Number.isFinite(attempts)
  let retries = 0
  for (;;) {
    try {
      return await attempt()
    } catch (error) {
      if (signal.aborted || retries >= attempts) {
        throw error
      }
      retries += 1
      await waitWithAbort(retryDelayMs(retry?.delay, retries, unbounded), signal, unbounded)
      if (signal.aborted) {
        throw new DOMException(abortMessage, "AbortError")
      }
    }
  }
}

function retryAttempts(attempts: number | undefined): number {
  if (typeof attempts !== "number" || Number.isNaN(attempts) || attempts <= 0) return 0
  return Math.floor(attempts)
}

function retryDelayMs(
  delay: NaosResourceRetryOptions["delay"],
  attempt: number,
  unbounded: boolean,
): number {
  const ms =
    typeof delay === "function"
      ? delay(attempt)
      : (delay ?? (unbounded ? Math.min(maxBackoff, 1000 * 2 ** (attempt - 1)) : 0))
  // setTimeout fires at once for delays past its 32-bit limit.
  return typeof ms !== "number" || Number.isNaN(ms) ? 0 : Math.min(maxTimeout, Math.max(0, ms))
}

function waitWithAbort(ms: number, signal: AbortSignal, yieldAlways: boolean): Promise<void> {
  // A delay function may have aborted the signal already: its abort event
  // won't fire again.
  if (signal.aborted || (ms === 0 && !yieldAlways)) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const candidate = timer as unknown as { unref?: () => void }
    if (typeof candidate.unref === "function") candidate.unref()
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener("abort", onAbort, { once: true })
  })
}
