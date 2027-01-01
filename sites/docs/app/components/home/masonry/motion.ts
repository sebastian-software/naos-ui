// Small helpers the walls, the cord and the plumb bob share.

export interface Point {
  x: number
  y: number
}

export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))

export const ease = (t: number) => t * t * (3 - 2 * t)

export const mix = (from: number, to: number, t: number) => from + (to - from) * t

/** The same number between 0 and 1 for the same seed, every time. */
export function chance(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return value - Math.floor(value)
}

/** A canvas's drawing context, sized for the screen's pixels but never beyond `most` of them. */
export function fitCanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  most = 12_000_000,
): number {
  const density = Math.min(devicePixelRatio || 1, 2, Math.sqrt(most / (width * height)))
  canvas.width = Math.round(width * density)
  canvas.height = Math.round(height * density)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  return density
}
