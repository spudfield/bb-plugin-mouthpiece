// Indicators that draw the sound itself.
import { chance, clamp, ease, ink, mix, noise, painted, soften, TAU, type Rgb } from "./kit"

/** An equalizer along the whole box, from low pitches at the left to high ones at the right. */
export const bars = painted("bars", "Bars", 56, () => {
  const STEP = 8, WIDE = 4
  let tall: number[] = [], loudest: number[] = []
  return ({ g, width, height, seconds, passed, level, turn, working, colors, spectrum }) => {
    const count = Math.floor((width + STEP - WIDE) / STEP), left = (width - count * STEP + STEP - WIDE) / 2
    const you = spectrum("you", count), voice = spectrum("voice", count)
    if (tall.length !== count) { tall = Array(count).fill(0); loudest = Array(count).fill(0.3) }
    // The colors of the sun, from the box up.
    const light = g.createLinearGradient(0, height, 0, 0)
    light.addColorStop(0, ink(mix(colors.text, colors.yellow, turn))); light.addColorStop(1, ink(mix(colors.blue, colors.red, turn)))
    g.fillStyle = light
    for (let i = 0; i < count; i++) {
      // Each is measured against the loudest its own pitch has been lately, since the high ones are always weak in speech.
      const heard = Math.max(you[i], voice[i])
      loudest[i] = Math.max(0.12, heard, ease(loudest[i], 0, 0.25, passed))
      // Neighbors hear nearly the same, so each also has a pace and a flutter of its own.
      const flutter = 0.35 + 0.65 * noise(seconds * 7, i + 1), pace = chance(i + 1)
      const loud = Math.max((heard / loudest[i]) ** 1.5 * flutter * clamp(level * 2.2), working * 0.3 * noise(seconds * 2.5, i + 1) ** 2)
      tall[i] = ease(tall[i], loud, loud > tall[i] ? 30 + 20 * pace : 5 + 6 * pace, passed)
      const high = WIDE / 2 + tall[i] * (height - WIDE / 2)
      g.globalAlpha = 0.3 + 0.7 * clamp(tall[i] * 3)
      g.beginPath(); g.roundRect(left + i * STEP, height - high, WIDE, high, [1.5, 1.5, 0, 0]); g.fill()
    }
  }
})

/** The last seconds of sound as a mountain range along the whole box, the newest in front. */
export const ridges = painted("ridges", "Unknown Pleasures", 72, () => {
  const ROWS = 13, rows: { heights: number[]; of: number }[] = []
  let since = 1, seed = 0
  return ({ g, width, height, passed, turn, level, colors, ...frame }) => {
    since += passed / 0.085
    if (since >= 1) {
      since %= 1; seed++
      const half = Math.ceil(width / 13), you = frame.spectrum("you", half), voice = frame.spectrum("voice", half)
      rows.unshift({ of: turn, heights: Array.from({ length: half * 2 }, (_, i) => {
        const middle = Math.abs(i / (half * 2 - 1) * 2 - 1), band = Math.min(half - 1, Math.floor(middle * half))
        return Math.exp(-((middle * 1.35) ** 4)) * (Math.max(you[band], voice[band]) * (0.55 + 0.45 * chance(i + seed * 91)) + 0.05 + 0.05 * noise(i * 0.5, seed))
      }) })
      rows.length = Math.min(rows.length, ROWS)
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      const far = (i + since) / ROWS, y = height - 2 - far * (height - 26), { heights, of } = rows[i], step = width / (heights.length - 1), rise = 34 - 12 * far
      const trace = () => heights.forEach((tall, x) => {
        const at = x * step, up = y - tall * rise
        if (!x) return g.moveTo(at, up)
        const before = at - step, from = y - heights[x - 1] * rise
        g.quadraticCurveTo(before, from, (before + at) / 2, (from + up) / 2)
      })
      // What is behind a ridge is hidden by it.
      g.globalCompositeOperation = "destination-out"
      g.beginPath(); trace(); g.lineTo(width, y + 8); g.lineTo(0, y + 8); g.fillStyle = "#000"; g.fill()
      g.globalCompositeOperation = "source-over"
      g.strokeStyle = ink(mix(colors.text, colors.accent, of), (1 - far) ** 0.8 * (0.55 + 0.45 * clamp(level * 3 + 0.3)))
      g.beginPath(); trace(); g.lineWidth = 1.3; g.stroke()
    }
  }
})

/** An oscilloscope: the sound's true shape as one line of light. It lingers a little. */
export const scope = painted("scope", "Oscilloscope", 60, () => {
  const POINTS = 200, KEPT = 7, trail: { shape: number[]; color: Rgb }[] = []
  return (frame) => {
    const { g, width, height, turn, seconds, passed, working, colors } = frame
    const you = frame.wave("you", POINTS), voice = frame.wave("voice", POINTS), before = trail[0]?.shape
    let shape = you.map((point, i) => point + voice[i])
    // Only the shape's curves, not every scratch in it.
    for (let pass = 0; pass < 3; pass++) shape = shape.map((point, i) => (shape[Math.max(0, i - 1)] + 2 * point + shape[Math.min(POINTS - 1, i + 1)]) / 4)
    shape = shape.map((point, i) => {
      const along = i / (POINTS - 1), idle = 0.025 * Math.sin(along * TAU * 2 + seconds * 1.4) + working * 0.32 * Math.sin(along * TAU * 5 - seconds * 8) * Math.exp(-(((along - (seconds * 0.55) % 1.4 + 0.2) / 0.16) ** 2))
      const now = clamp((point + idle) * Math.sin(Math.PI * along) ** 0.8, -1, 1)
      return before ? ease(before[i], now, 38, passed) : now
    })
    trail.unshift({ shape, color: mix(colors.text, colors.green, turn) })
    trail.length = Math.min(trail.length, KEPT)
    g.lineJoin = g.lineCap = "round"
    for (let age = trail.length - 1; age >= 0; age--) {
      const { shape, color } = trail[age], x = (at: number) => at / (POINTS - 1) * width, y = (at: number) => height / 2 - shape[at] * (height / 2 - 5)
      g.beginPath(); g.moveTo(x(0), y(0))
      for (let at = 1; at < POINTS - 1; at++) g.quadraticCurveTo(x(at), y(at), (x(at) + x(at + 1)) / 2, (y(at) + y(at + 1)) / 2)
      for (const [wide, strength] of age ? [[2.5, 0.1 * (1 - age / KEPT)]] : [[13, 0.05], [7, 0.1], [3.6, 0.25], [1.7, 1]]) { g.lineWidth = wide; g.strokeStyle = ink(color, strength); g.stroke() }
    }
    soften(frame, 110)
  }
})
