import { For } from "@naos-ui/core"

export function VirtualFeed({ posts = [] }: { posts?: Array<{ id: string; text: string }> } = {}) {
  return (
    <ul role="list">
      <For each={posts} virtual={{ estimate: 64, scroller: "window", anchor: "end" }}>
        {(post) => <li key={post.id}>{post.text}</li>}
      </For>
    </ul>
  )
}
