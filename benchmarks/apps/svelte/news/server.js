import { render as renderComponent } from "svelte/server"

import NewsApp from "./NewsApp.svelte"

export const render = () => renderComponent(NewsApp).body
