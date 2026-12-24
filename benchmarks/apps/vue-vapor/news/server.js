import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"

import NewsApp from "./NewsApp.vue"

export const render = () => renderToString(createSSRApp(NewsApp))
