/**
 * Whether any record adds, removes or changes an element matching `selector`.
 * Collections observe their subtree, so this skips edits inside item content,
 * such as text changing in a tab panel, which need no rebind (#348).
 */
export function touchesItems(records: readonly MutationRecord[], selector: string): boolean {
  return records.some((record) => {
    if (record.type !== "childList")
      return record.target instanceof Element && record.target.matches(selector)
    for (const list of [record.addedNodes, record.removedNodes]) {
      for (const node of list) {
        if (node instanceof Element && (node.matches(selector) || node.querySelector(selector)))
          return true
      }
    }
    return false
  })
}
