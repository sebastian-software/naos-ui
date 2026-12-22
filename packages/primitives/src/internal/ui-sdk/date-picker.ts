import { dateFormatter } from "@ui-sdk/core/date"

const dayFormatters = new Map<string, Intl.DateTimeFormat>()
const dayLabelsByLocale = new Map<string, string[]>()

function formatDay(locale: string, dayOfMonth: number): string {
  let labels = dayLabelsByLocale.get(locale)
  if (!labels) {
    labels = []
    dayLabelsByLocale.set(locale, labels)
  }
  let cached = labels[dayOfMonth]
  if (cached === undefined) {
    let formatter = dayFormatters.get(locale)
    if (!formatter) {
      formatter = dateFormatter(locale, { day: "numeric" })
      dayFormatters.set(locale, formatter)
    }
    cached = formatter.format(Date.UTC(2000, 0, dayOfMonth))
    labels[dayOfMonth] = cached
  }
  return cached
}

const partSelectors = [
  ["ui-calendar-weekdays", "table-head"],
  ["ui-calendar-weekday", "table-header"],
  ["ui-calendar-weeks", "table-body"],
  ["ui-calendar-week > [role=gridcell]", "table-cell"],
] as const

const calendarPartsQuery =
  "ui-calendar-weekdays, ui-calendar-weekday, ui-calendar-weeks, ui-calendar-week, ui-calendar-day"

function addPart(node: Element, part: string) {
  if (node.part) {
    if (!node.part.contains(part)) node.part.add(part)
    return
  }
  const current = node.getAttribute("part")
  const tokens = current ? current.split(/\s+/).filter(Boolean) : []
  if (!tokens.includes(part)) node.setAttribute("part", [...tokens, part].join(" "))
}

function decorateDay(day: Element, locale: string) {
  const value = day.getAttribute("value")
  const target = day.querySelector<HTMLElement>("[part~='cell-trigger']")
  if (value === null || !target) return
  if (day.getAttribute("data-value") !== value) day.setAttribute("data-value", value)
  const label = formatDay(locale, Number(value.slice(8)))
  if (target.textContent !== label) target.textContent = label
}

function decorateElement(element: Element, locale: string) {
  switch (element.localName) {
    case "ui-calendar-day":
      decorateDay(element, locale)
      return
    case "ui-calendar-weekday":
      addPart(element, "table-header")
      return
    case "ui-calendar-week":
      for (const child of element.children) {
        if (child.getAttribute("role") === "gridcell") addPart(child, "table-cell")
        if (child.localName === "ui-calendar-day") decorateDay(child, locale)
      }
      return
    case "ui-calendar-weekdays":
      addPart(element, "table-head")
      for (const node of element.querySelectorAll("ui-calendar-weekday"))
        addPart(node, "table-header")
      return
    case "ui-calendar-weeks":
      addPart(element, "table-body")
      for (const node of element.querySelectorAll("ui-calendar-week > [role=gridcell]"))
        addPart(node, "table-cell")
      for (const day of element.querySelectorAll("ui-calendar-day")) decorateDay(day, locale)
      return
    default:
      if (
        element.getAttribute("role") === "gridcell" &&
        element.parentElement?.localName === "ui-calendar-week"
      ) {
        addPart(element, "table-cell")
      }
      if (element.childElementCount === 0 || !element.querySelector(calendarPartsQuery)) return
      decorateScope(element, locale)
  }
}

function decorateScope(scope: ParentNode, locale: string) {
  for (const [selector, part] of partSelectors) {
    for (const node of scope.querySelectorAll(selector)) addPart(node, part)
  }
  for (const day of scope.querySelectorAll("ui-calendar-day")) decorateDay(day, locale)
}

export function decorateCalendar(root: ParentNode): () => void {
  // The compiler mounts <template> children outside template.content. Build
  // the SDK's documented day template before replacing its generated weeks.
  const weeks = root.querySelector("ui-calendar-weeks")
  if (weeks && !weeks.querySelector(":scope > template")) {
    const replacement = document.createElement("ui-calendar-weeks")
    const template = document.createElement("template")
    // Parse in the template's inert document so custom-element constructors
    // run only after each clone has its as-child target in place.
    template.innerHTML = `<ui-calendar-day as-child part="table-cell"><span part="cell-trigger"></span></ui-calendar-day>`
    replacement.append(template)
    // Let the SDK release the old day bindings before registering the same
    // dates on new targets. Otherwise Firefox loses their keyboard handlers.
    const marker = document.createComment("calendar weeks")
    weeks.replaceWith(marker)
    queueMicrotask(() => marker.replaceWith(replacement))
  }

  const picker = root.querySelector("ui-date-picker")
  const trigger = root.querySelector('[part~="trigger"]')
  const currentLocale = () => picker?.getAttribute("locale") || "en-US"

  const syncTrigger = () => {
    if (!trigger) return
    if (trigger.getAttribute("aria-haspopup") !== "grid")
      trigger.setAttribute("aria-haspopup", "grid")
    if (trigger.getAttribute("aria-controls") !== "naos-date-picker-grid")
      trigger.setAttribute("aria-controls", "naos-date-picker-grid")
  }

  syncTrigger()
  decorateScope(root, currentLocale())

  const observer = new MutationObserver((records) => {
    let needsTrigger = false
    let needsLocale = false
    let added: Element[] | null = null
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.attributeName === "locale" && record.target === picker) {
          needsLocale = true
        } else if (
          record.target === trigger &&
          (record.attributeName === "aria-haspopup" || record.attributeName === "aria-controls")
        ) {
          needsTrigger = true
        }
        continue
      }
      if (record.type === "childList") {
        for (const node of record.addedNodes) {
          if (node instanceof Element) (added ??= []).push(node)
        }
      }
    }
    if (needsTrigger) syncTrigger()
    if (needsLocale) {
      const locale = currentLocale()
      for (const day of root.querySelectorAll("ui-calendar-day")) decorateDay(day, locale)
    }
    if (added) {
      const locale = currentLocale()
      for (const element of added) decorateElement(element, locale)
    }
  })
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-haspopup", "aria-controls", "locale"],
  })
  return () => observer.disconnect()
}
