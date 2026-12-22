const hiddenThumbProperties = new Set([
  "opacity",
  "clip-path",
  "overflow",
  "white-space",
  "border",
  "padding",
])

// The SDK hides the native range input inline. Naos exposes that input as its
// public thumb part, so keep it visible and styleable while the SDK positions
// its surrounding thumb element.
export function exposeSliderThumb(input: HTMLInputElement): () => void {
  const { style } = input
  for (const property of hiddenThumbProperties) {
    if (style.getPropertyValue(property)) style.removeProperty(property)
  }
  const ownDescriptor = Object.getOwnPropertyDescriptor(style, "setProperty")
  const originalSetProperty = style.setProperty
  Object.defineProperty(style, "setProperty", {
    configurable: true,
    writable: true,
    value(property: string, value: string | null, priority?: string) {
      if (hiddenThumbProperties.has(property)) return
      return originalSetProperty.call(this, property, value, priority)
    },
  })
  return () => {
    if (ownDescriptor) Object.defineProperty(style, "setProperty", ownDescriptor)
    else delete (style as { setProperty?: unknown }).setProperty
  }
}
