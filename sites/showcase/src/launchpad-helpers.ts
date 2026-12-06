export type ThemeKey = "slate" | "midnight" | "indigo" | "warm"
export type FormEntry = { readonly key: string; readonly value: string }

export const THEME_TOKENS: Record<ThemeKey, string> = {
  slate: `--naos-accent: #0d7468;\n--naos-surface: #ffffff;\n--naos-border: #cbd5e1;\n--naos-radius: 8px;`,
  midnight: `--naos-accent: #14b8a6;\n--naos-surface: #1e293b;\n--naos-border: #334155;\n--naos-radius: 8px;`,
  indigo: `--naos-accent: #4338ca;\n--naos-surface: #ffffff;\n--naos-border: #c7d2fe;\n--naos-radius: 10px;`,
  warm: `--naos-accent: #b45309;\n--naos-surface: #fffdf9;\n--naos-border: #d6ccc0;\n--naos-radius: 6px;`,
}

export function computeReadiness(items: readonly FormEntry[]): number {
  const filled = items.filter((entry) => entry.value.trim().length > 0).length
  return Math.min(100, Math.round((filled / 12) * 100))
}

export function readFormEntries(root: ParentNode): FormEntry[] {
  const form = root.querySelector<HTMLFormElement>("[data-launchpad-form]")
  if (!form) return []
  const fd = new FormData(form)
  const next: FormEntry[] = []
  for (const [key, value] of fd.entries()) {
    next.push({ key, value: typeof value === "string" ? value : value.name })
  }
  return next
}
