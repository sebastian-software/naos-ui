import { defineConfig } from "tsdown/config"

export default defineConfig({
  clean: true,
  deps: {
    skipNodeModulesBundle: true,
  },
  dts: {
    build: true,
    tsconfig: "./tsconfig.build.json",
  },
  entry: {
    index: "./src/index.ts",
    "jsx-dev-runtime": "./src/jsx-dev-runtime.ts",
    "jsx-runtime": "./src/jsx-runtime.ts",
  },
  failOnWarn: false,
  format: ["esm", "cjs"],
  platform: "node",
  sourcemap: true,
  target: "node22",
})
