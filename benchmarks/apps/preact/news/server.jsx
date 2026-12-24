import { renderToString } from "preact-render-to-string"

import { NewsApp } from "./news-app.jsx"

export const render = () => renderToString(<NewsApp />)
