import { For } from "@naos-ui/core"
import { OVERSCAN } from "./sizes.ts"

const ROW = 36

export function VirtualConstants({ posts = [] }: { posts?: Array<{ id: string; title: string }> } = {}) {
  return (
    <section role="feed" aria-label="Posts">
      <For each={posts} virtual={{ size: ROW * 2, overscan: OVERSCAN }}>
        {(post) => (
          <article key={post.id} tabindex="0" aria-setsize="-1">
            {post.title}
          </article>
        )}
      </For>
    </section>
  )
}
