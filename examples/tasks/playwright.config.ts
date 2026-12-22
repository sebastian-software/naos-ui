import { defineConfig, devices } from "@playwright/test"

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
    baseURL: "http://127.0.0.1:4176",
  },
  webServer: [
    {
      command: "pnpm vite --host 127.0.0.1 --port 4176",
      reuseExistingServer: !process.env.CI,
      url: "http://127.0.0.1:4176",
    },
    {
      command: "pnpm vite build && pnpm vite preview --host 127.0.0.1 --port 4177",
      reuseExistingServer: false,
      url: "http://127.0.0.1:4177",
    },
  ],
})
