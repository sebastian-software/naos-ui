import { fileURLToPath } from "node:url"

import { apiDescriptions } from "./api-descriptions.mjs"

// Ardo merges this with its own Vite config (see ardo.config.ts for the site).
export default {
  plugins: [
    apiDescriptions({
      // ardo.config.ts `api.out`, inside the routes directory.
      dir: fileURLToPath(new URL("app/routes/core-api/", import.meta.url)),
      fallback:
        "Generated reference for every export of @naos-ui/core: components, functions, types and variables.",
    }),
  ],
}
