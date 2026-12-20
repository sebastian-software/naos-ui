/**
 * The locale a primitive formats in when its `locale` is empty: the nearest
 * `lang` around `element`, across shadow roots, then the browser's language,
 * then American English (#307). An empty `lang` means "unknown".
 */
export function hostLocale(element: Element): string {
  let node: Element | undefined = element
  let lang: string | null | undefined
  while (node && lang == null) {
    lang = node.closest("[lang]")?.getAttribute("lang")
    node = (node.getRootNode() as Partial<ShadowRoot>).host
  }
  try {
    return Intl.getCanonicalLocales(lang || navigator.language)[0] ?? "en-US"
  } catch {
    return "en-US"
  }
}

/**
 * `template` with its `{placeholder}` replaced by `value`, as in an `i18n`
 * entry like `"Remove {file}"`. The function replacer keeps `$` in `value` literal.
 */
export const fillText = (template: string, value: string) =>
  template.replace(/\{\w+\}/, () => value)
