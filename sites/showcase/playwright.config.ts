import { defineConfig, devices } from "@playwright/test"

// tests/pages-base.spec.ts runs a production build under /showcase/ on a
// static server that behaves like GitHub Pages (see scripts/serve-pages-preview.mjs).
const pagesPreviewDir = "node_modules/.pages-preview/showcase"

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
    baseURL: "http://127.0.0.1:4179",
  },
  webServer: [
    {
      command: "pnpm vite --host 127.0.0.1 --port 4179",
      env: { NAOS_SHOWCASE_ORIGIN: "http://127.0.0.1:4179" },
      reuseExistingServer: !process.env.CI,
      url: "http://127.0.0.1:4179",
    },
    {
      command:
        `pnpm vite build --logLevel warn --emptyOutDir --outDir ${pagesPreviewDir} && ` +
        `node ../../scripts/serve-pages-preview.mjs --port 4189 --dir /showcase/=${pagesPreviewDir} ` +
        "--spa /showcase/hydration/=/showcase/hydration.html --spa /showcase/",
      env: { NAOS_SHOWCASE_BASE: "/showcase/", NAOS_SHOWCASE_ORIGIN: "http://127.0.0.1:4189" },
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      url: "http://127.0.0.1:4189/showcase/",
    },
  ],
})
