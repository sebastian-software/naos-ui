import { hydrate } from "preact"

import { whenHydrationStarts } from "../../../shared/news-data.js"
import { NewsApp } from "./news-app.jsx"

whenHydrationStarts(() => hydrate(<NewsApp />, document.getElementById("main")))
