import { defineConfig } from "vite"
import { naos } from "@naos-ui/vite"

export default defineConfig({
  // dts writes src/app-counter.wc.tsx.d.ts, which types <app-counter> for TypeScript.
  plugins: [naos({ dts: true })],
})
