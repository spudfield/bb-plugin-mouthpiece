// Small helpers for speech and text, shared by the talk and its providers.

// Chinese, Japanese and Thai are written without spaces: each of their characters counts as a word.
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー]`
const SPOKEN = new RegExp(`${UNSPACED}|(?:(?!${UNSPACED})\\S)*?[\\p{L}\\p{N}](?:(?!${UNSPACED})\\S)*`, "gu")
const WORD = new RegExp(`${UNSPACED}|(?:(?!${UNSPACED})[\\p{L}\\p{M}\\p{N}])+`, "gu")

/** The words of a line that are spoken, with where each begins: those with a letter or digit in them. */
export function spoken(text: string) {
  return [...text.matchAll(SPOKEN)].map((match) => ({ word: match[0], at: match.index }))
}

/** Lowercase words only, to compare what was heard with what was written. */
export function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? []
}

/** Whether audio carries sound above `level`. Every eighth sample's high byte is enough to tell. */
export function loud(pcm: Uint8Array, level = 500) {
  for (let i = 1; i < pcm.length; i += 16) if (Math.abs((pcm[i] << 24) >> 16) > level) return true
  return false
}

/** How loud PCM16 is, as the root mean square of its samples: 1 is the loudest there is. */
export function level(pcm: Buffer) {
  let sum = 0
  for (let i = 0; i + 1 < pcm.length; i += 2) sum += (pcm.readInt16LE(i) / 32768) ** 2
  return Math.sqrt(sum / Math.max(1, pcm.length >> 1))
}

/** Shorten to `max` characters, keeping the start. */
export function trim(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

/** Shorten to `max` characters, keeping the start and the end. */
export function middleOut(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max / 2)} … ${text.slice(-max / 2)}`
}

/** Something the user has to put right first, so that trying again is no use. */
export class SetupError extends Error {}

export function problem(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
