// The colors of BB's theme, for indicators. Every BB theme sets these variables, the user's own too.
import type { Colors } from "../indicator"

const VARIABLES = {
  page: "--canvas", text: "--foreground", accent: "--primary",
  blue: "--timeline-accent", green: "--success", yellow: "--warning", red: "--destructive", purple: "--pr-merged",
} satisfies Record<keyof Colors, string>

export function themeColors(element: Element): Colors {
  const style = getComputedStyle(element), colors = {} as Colors
  for (const name of Object.keys(VARIABLES) as (keyof Colors)[]) colors[name] = rgb(style.getPropertyValue(VARIABLES[name]) || style.color)
  // The default theme's own color is a grey: its blue stands out more.
  if (isGrey(colors.accent)) colors.accent = colors.blue
  return colors
}

function isGrey(color: string) {
  const parts = color.match(/\d+/g)!.map(Number)
  return Math.max(...parts) - Math.min(...parts) < 24
}

const known = new Map<string, string>()
let pixel: CanvasRenderingContext2D | null = null

/** Any CSS color as plain red, green and blue, by painting a pixel with it. */
function rgb(color: string) {
  let plain = known.get(color)
  if (!plain) {
    pixel ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!
    pixel.clearRect(0, 0, 1, 1)
    pixel.fillStyle = color
    pixel.fillRect(0, 0, 1, 1)
    const [red, green, blue] = pixel.getImageData(0, 0, 1, 1).data
    known.set(color, plain = `rgb(${red}, ${green}, ${blue})`)
  }
  return plain
}
