import * as harness from "@naos-ui/testing"

import "../src/board.wc.tsx"
import "../src/task-detail.wc.tsx"

declare global {
  interface Window {
    harness: typeof harness
  }
}

window.harness = harness
