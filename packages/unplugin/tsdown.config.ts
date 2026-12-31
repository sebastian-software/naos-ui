import { defineConfig } from "tsdown/config"

export default defineConfig({
  clean: true,
  deps: {
    neverBundle: true,
  },
  dts: {
    build: true,
    tsconfig: "./tsconfig.build.json",
  },
  entry: {
    factory: "./src/factory.ts",
    index: "./src/index.ts",
  },
  failOnWarn: false,
  format: ["esm", "cjs"],
  // The CommonJS build keeps `naosPlugin` and the default export side by side.
  outputOptions: { exports: "named" },
  platform: "node",
  sourcemap: true,
  target: "node22",
})
