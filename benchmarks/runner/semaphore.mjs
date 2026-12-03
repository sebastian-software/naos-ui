// Machine-wide concurrency guard.
//
// Several agents benchmark on the same machine at the same time. Each
// benchmark run holds one of N slots (default 3, env NAOS_BENCH_SLOTS) for
// its whole duration, so the machine is never oversubscribed with browsers.
//
// A slot is a directory `<tmp>/naos-bench-slots/slot-<n>` created with an
// atomic mkdir. It contains `owner.json` with the owning pid; a slot whose
// owner process is gone is stale and gets reclaimed. Reclaiming happens under
// a short-lived `takeover` lock so that two waiters cannot both remove a slot
// (and one of them the new owner's fresh claim).

import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

const baseDirectory = join(tmpdir(), "naos-bench-slots")
const OWNERLESS_GRACE_MS = 30_000
const TAKEOVER_STALE_MS = 10_000

export function slotCount() {
  const configured = Number.parseInt(process.env.NAOS_BENCH_SLOTS ?? "", 10)
  return Number.isInteger(configured) && configured > 0 ? configured : 3
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return error.code === "EPERM"
  }
}

function tryMkdir(directory) {
  try {
    mkdirSync(directory)
    return true
  } catch (error) {
    if (error.code === "EEXIST") return false
    throw error
  }
}

function isStale(slotDirectory) {
  try {
    const owner = JSON.parse(readFileSync(join(slotDirectory, "owner.json"), "utf8"))
    return !isAlive(owner.pid)
  } catch {
    // Claimed but no (readable) owner file: either a claim in progress or a
    // crash between mkdir and write. Only reclaim after a grace period.
    try {
      return Date.now() - statSync(slotDirectory).mtimeMs > OWNERLESS_GRACE_MS
    } catch {
      return false
    }
  }
}

function reclaimIfStale(slotDirectory) {
  const takeover = join(baseDirectory, "takeover")
  if (!tryMkdir(takeover)) {
    try {
      if (Date.now() - statSync(takeover).mtimeMs > TAKEOVER_STALE_MS) {
        rmSync(takeover, { force: true, recursive: true })
      }
    } catch {
      // someone else cleaned it up
    }
    return
  }
  try {
    // Re-check under the lock: the slot may have been reclaimed and re-claimed.
    if (isStale(slotDirectory)) rmSync(slotDirectory, { force: true, recursive: true })
  } finally {
    rmSync(takeover, { force: true, recursive: true })
  }
}

function tryAcquire(slots) {
  for (let index = 0; index < slots; index += 1) {
    const slotDirectory = join(baseDirectory, `slot-${index}`)
    if (tryMkdir(slotDirectory)) {
      writeFileSync(
        join(slotDirectory, "owner.json"),
        JSON.stringify({
          argv: process.argv.slice(1),
          pid: process.pid,
          since: new Date().toISOString(),
        }),
      )
      return slotDirectory
    }
    if (isStale(slotDirectory)) reclaimIfStale(slotDirectory)
  }
  return null
}

/**
 * Waits for a free slot and returns a `release()` function. The slot is also
 * released when the process exits or receives SIGINT/SIGTERM.
 */
export async function acquireBenchmarkSlot({ log = () => {} } = {}) {
  mkdirSync(baseDirectory, { recursive: true })
  const slots = slotCount()
  const startedWaiting = Date.now()
  let announced = false
  let slotDirectory = tryAcquire(slots)
  while (!slotDirectory) {
    if (!announced) {
      log(`All ${slots} benchmark slots are busy (${baseDirectory}); waiting...`)
      announced = true
    }
    await sleep(500 + Math.random() * 1500)
    slotDirectory = tryAcquire(slots)
  }
  if (announced)
    log(`Got a benchmark slot after ${Math.round((Date.now() - startedWaiting) / 1000)}s.`)

  let released = false
  const release = () => {
    if (released) return
    released = true
    rmSync(slotDirectory, { force: true, recursive: true })
  }
  process.once("exit", release)
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => {
      release()
      process.exit(130)
    })
  }
  return release
}
