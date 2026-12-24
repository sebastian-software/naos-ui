import { renderToString } from "react-dom/server"

import { NewsApp } from "./news-app.jsx"

export const render = () => renderToString(<NewsApp />)
