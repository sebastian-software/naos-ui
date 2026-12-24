import { createVaporSSRApp } from "vue"

import { whenHydrationStarts } from "../../../shared/news-data.js"
import NewsApp from "./NewsApp.vue"

whenHydrationStarts(() => createVaporSSRApp(NewsApp).mount("#main"))
