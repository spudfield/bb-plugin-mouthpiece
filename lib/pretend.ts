// A few seconds of talk, over and over, to show an indicator with: the user asks, the agent works, then answers.
import type { Moment } from "../indicator"

const ANSWER = "All of the tests pass now, and the tide clock is running again.".split(" ")

/** Loudness as speech has it: syllables, some stronger than others, with a breath between phrases. */
function speech(seconds: number) {
  const beat = seconds * 4.6, syllable = Math.floor(beat)
  const strong = 0.45 + 0.55 * Math.abs(Math.sin(syllable * 12.9898) * 43758.5453 % 1)
  return syllable % 9 === 8 ? 0 : strong * Math.sin(Math.PI * (beat - syllable)) ** 0.7
}

export function pretend(): Omit<Moment, "colors"> {
  // `at` is the moment in the talk, from 0 to 10.
  const seconds = performance.now() / 1000, at = seconds % 10
  const loud = speech(seconds), who = at < 3 ? "you" : at >= 4.6 && at < 9 ? "voice" : null
  const [you, voice] = [who === "you" ? loud : 0, who === "voice" ? loud : 0]
  const level = { you, voice }
  return {
    you, voice,
    state: who === "voice" ? "speaking" : at >= 3 && at < 4.6 ? "working" : "listening",
    words: who === "voice" ? ANSWER.slice(0, Math.ceil((at - 4.6) * 3.4)).join(" ") : "",
    // A voice's pitch and two of its overtones, which move with the vowels.
    spectrum: (of, bands) => Array.from({ length: bands }, (_, band) => {
      const pitch = band / bands, hump = (center: number, wide: number) => Math.exp(-(((pitch - center) / wide) ** 2))
      const vowel = Math.sin(Math.floor(seconds * 4.6) * 2.4)
      return Math.min(1, level[of] * (hump(0.12, 0.1) + 0.8 * hump(0.42 + 0.1 * vowel, 0.1) + 0.6 * hump(0.72 - 0.08 * vowel, 0.12) + 0.12 * Math.abs(Math.sin(band * 7 + seconds * 9))))
    }),
    wave: (of, points) => Array.from({ length: points }, (_, point) => {
      const along = point / points * 2 * Math.PI
      return level[of] * (0.5 * Math.sin(along * 4) + 0.3 * Math.sin(along * 9 + seconds * 3) + 0.2 * Math.sin(along * 21 - seconds * 5))
    }),
  }
}
