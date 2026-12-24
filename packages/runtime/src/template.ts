/** Minimal shape accepted from an application-owned Trusted Types policy. */
export type TemplateHtmlPolicy = {
  createHTML(source: string): unknown
}

let templateHtmlPolicy: TemplateHtmlPolicy | undefined

/** The compiler-produced HTML that `createTemplate()` is passing to the policy right now. */
let pendingTemplateHtml: string | undefined

/**
 * Configures the policy used by generated template-backend components.
 *
 * Applications that enforce `require-trusted-types-for 'script'` must supply
 * their own policy before connecting a component compiled with
 * `domBackend: "template"` or a selected `"auto"` component. Naos never
 * creates a policy name on the application's behalf. Use
 * `verifyTemplateHtml` as the policy's `createHTML` so the policy accepts
 * only the HTML Naos is initializing:
 *
 * ```ts
 * configureTemplateHtmlPolicy(
 *   trustedTypes.createPolicy("app-naos", { createHTML: verifyTemplateHtml }),
 * )
 * ```
 */
export function configureTemplateHtmlPolicy(policy: TemplateHtmlPolicy | undefined): void {
  templateHtmlPolicy = policy
}

/**
 * Trusted Types `createHTML` callback for the policy passed to
 * `configureTemplateHtmlPolicy()`.
 *
 * Returns `html` only while Naos initializes a compiler-generated template
 * with exactly that HTML, and throws for any other call, so the policy is not
 * a general string-to-HTML conversion even if other code gets hold of it.
 */
export function verifyTemplateHtml(html: string): string {
  if (pendingTemplateHtml === undefined || html !== pendingTemplateHtml) {
    throw new TypeError(
      "Naos template policies only accept HTML that Naos is initializing for a compiled component.",
    )
  }
  return html
}

/**
 * Creates a detached HTML template from compiler-generated static HTML, using
 * the configured Trusted Types policy.
 *
 * Generated code calls this as a tagged template literal without
 * substitutions (`createTemplate\`<p>...</p>\``). Plain strings and literals
 * with `${}` substitutions are rejected so that runtime data cannot reach the
 * HTML parser through this helper.
 */
export function createTemplate(strings: TemplateStringsArray): HTMLTemplateElement {
  if (!isStaticTemplateLiteral(strings)) {
    throw new TypeError(
      "createTemplate() only accepts a tagged template literal without substitutions. Recompile the component with the current Naos compiler.",
    )
  }
  const html = strings[0]!
  const template = document.createElement("template")
  pendingTemplateHtml = html
  try {
    template.innerHTML = (templateHtmlPolicy ? templateHtmlPolicy.createHTML(html) : html) as string
  } catch (error) {
    throw new Error(
      "Naos could not initialize a template. If this application enforces Trusted Types, call configureTemplateHtmlPolicy() with an application-owned policy that uses verifyTemplateHtml before connecting template-backend components.",
      { cause: error },
    )
  } finally {
    pendingTemplateHtml = undefined
  }
  if (template.content && html.includes("<!--naos-hole-->")) {
    replaceHoleComments(template.content)
  }
  return template
}

/**
 * Replaces compiler-emitted `<!--naos-hole-->` placeholders with empty `Text`
 * nodes once on the cached template fragment. Never calls `normalize()`, so
 * adjacent text holes and static-text/hole neighbors remain distinct nodes
 * across every `cloneNode(true)`.
 */
function replaceHoleComments(root: Node): void {
  // A tree walker reads no sibling of a form, whose fields can hide one. The
  // template's own document has no named elements that could hide the method.
  // 128 is NodeFilter.SHOW_COMMENT.
  const walker = root.ownerDocument!.createTreeWalker(root, 128)
  const holes: Comment[] = []
  for (let node; (node = walker.nextNode() as Comment | null);) {
    if (node.data === "naos-hole") holes.push(node)
  }
  for (const hole of holes) hole.replaceWith(document.createTextNode(""))
}

function isStaticTemplateLiteral(strings: unknown): strings is TemplateStringsArray {
  if (!Array.isArray(strings) || strings.length !== 1 || typeof strings[0] !== "string") {
    return false
  }
  // Engines freeze both arrays of a template literal and define `raw` as a
  // non-enumerable own property. A plain string or an array built from data
  // fails this check. JavaScript cannot prove where an array came from, so code
  // that deliberately builds a look-alike can still pass; the check keeps
  // runtime data from reaching the parser by accident, as in Lit.
  const descriptor = Object.getOwnPropertyDescriptor(strings, "raw")
  return (
    descriptor !== undefined &&
    descriptor.enumerable === false &&
    Array.isArray(descriptor.value) &&
    Object.isFrozen(strings) &&
    Object.isFrozen(descriptor.value)
  )
}
