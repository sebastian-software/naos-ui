import { defineConfig, devices } from "@playwright/test"

// tests/pages-base.spec.ts runs a production build under /demos/ on a static
// server that behaves like GitHub Pages (see scripts/serve-pages-preview.mjs).
const pagesPreviewDir = "node_modules/.pages-preview/demos"

export default defineConfig({
  forbidOnly: Boolean(process.env.CI),
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
  testDir: "./tests",
  use: {
    baseURL: "http://127.0.0.1:4175",
  },
  webServer: [
    {
      command: "pnpm vite --host 127.0.0.1 --port 4175",
      reuseExistingServer: !process.env.CI,
      url: "http://127.0.0.1:4175",
    },
    {
      command:
        `pnpm vite build --logLevel warn --emptyOutDir --outDir ${pagesPreviewDir} && ` +
        `node ../../scripts/serve-pages-preview.mjs --port 4185 --dir /demos/=${pagesPreviewDir} ` +
        "--spa /demos/",
      env: { NAOS_DEMO_BASE: "/demos/" },
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      url: "http://127.0.0.1:4185/demos/",
    },
  ],
})
