/** Writes the agent's words letter by letter, and keeps up however fast they come. A sentence stays a while after it is said. */
export function typewriter() {
  let line = "", typed = 0, held = 0
  /** The lines written so far, in the font of `g`, none wider than `room`. */
  return (g: CanvasRenderingContext2D, words: string, passed: number, room: number) => {
    if (words) {
      if (!words.startsWith(line.slice(0, 6))) typed = 0
      line = words; held = 2.5
    } else if ((held -= passed) <= 0) { line = ""; typed = 0 }
    typed = Math.min(line.length, typed + passed * (32 + Math.max(0, line.length - typed - 14) * 6))
    const lines = [""]
    // Broken as the whole sentence will be, so no word jumps to the next line while it is written.
    for (const word of line.split(/\s+/)) { const longer = `${lines.at(-1)} ${word}`.trim(); if (lines.at(-1) && g.measureText(longer).width > room) lines.push(word); else lines[lines.length - 1] = longer }
    let count = Math.floor(typed), at = 0
    while (at < lines.length - 1 && count > lines[at].length) { count -= lines[at].length + 1; at++ }
    return line ? [...lines.slice(0, at), lines[at].slice(0, count)] : []
  }
}
