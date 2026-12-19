/**
 * Public platform helpers.
 *
 * Generated components import the execution kernel from `@naos-ui/runtime/internal`.
 * Application code should normally not need either entry point directly.
 */

export {
  configureTemplateHtmlPolicy,
  type TemplateHtmlPolicy,
  verifyTemplateHtml,
} from "./template.js"

/** Event flags for {@link createNaosEvent}. */
export type EventInitOptions = {
  bubbles?: boolean
  cancelable?: boolean
  composed?: boolean
}

/**
 * Create a `CustomEvent` with Naos defaults: bubbling, composed and not
 * cancelable unless `options` says otherwise.
 */
export function createNaosEvent<Detail>(
  name: string,
  detail: Detail,
  options: Readonly<EventInitOptions> = {},
): CustomEvent<Detail> {
  return new CustomEvent(name, {
    bubbles: options.bubbles ?? true,
    cancelable: options.cancelable ?? false,
    composed: options.composed ?? true,
    detail,
  })
}

/**
 * Queue `callback` on the microtask channel generated components use for
 * batched updates.
 */
export function scheduleNaosUpdate(callback: () => void): void {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(callback)
    return
  }

  Promise.resolve().then(callback)
}
