import { generateHydrationScript, renderToString } from "@solidjs/web"

import { NewsApp } from "./news-app.jsx"

export const render = () => ({
  app: renderToString(() => <NewsApp />),
  head: generateHydrationScript(),
})
