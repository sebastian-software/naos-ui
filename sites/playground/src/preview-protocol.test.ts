import { describe, expect, it } from "vitest"

import { MAX_FRAME_TEXT, parseFrameMessage } from "./preview-protocol"

describe("parseFrameMessage", () => {
  it("accepts the messages the preview frame sends", () => {
    expect(parseFrameMessage({ type: "ready" })).toEqual({ type: "ready" })
    expect(parseFrameMessage({ type: "mounted", extra: true })).toEqual({ type: "mounted" })
    expect(parseFrameMessage({ type: "runtime-error", message: "boom" })).toEqual({
      type: "runtime-error",
      message: "boom",
    })
    expect(
      parseFrameMessage({
        type: "event",
        event: "naos-select",
        detail: "{}",
        forms: [{ name: "a", tags: ["x", "y"] }],
      }),
    ).toEqual({
      type: "event",
      event: "naos-select",
      detail: "{}",
      forms: [{ name: "a", tags: ["x", "y"] }],
    })
  })

  it("drops anything malformed, since the user's code can post to the page too", () => {
    expect(parseFrameMessage(null)).toBeNull()
    expect(parseFrameMessage("ready")).toBeNull()
    expect(parseFrameMessage({ type: "run", code: "alert(1)" })).toBeNull()
    expect(parseFrameMessage({ type: "mount-error", message: { toString: () => "x" } })).toBeNull()
    expect(
      parseFrameMessage({ type: "runtime-error", message: "x".repeat(MAX_FRAME_TEXT + 1) }),
    ).toBeNull()
    expect(parseFrameMessage({ type: "forms", forms: [{ name: { nested: true } }] })).toBeNull()
    expect(parseFrameMessage({ type: "forms", forms: [null] })).toBeNull()
    expect(parseFrameMessage({ type: "event", event: "x", detail: "y" })).toBeNull()
  })
})
