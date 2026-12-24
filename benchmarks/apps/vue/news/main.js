import { createSSRApp } from "vue"

import { whenHydrationStarts } from "../../../shared/news-data.js"
import NewsApp from "./NewsApp.vue"

whenHydrationStarts(() => createSSRApp(NewsApp).mount("#main"))
