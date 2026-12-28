// Every voice at the same loudness, whichever service it comes from. Services differ a lot, and so
// do the voices of one.

/** The power of speech that measures this many LUFS, the standard scale of how loud something sounds. */
const power = (lufs: number) => 10 ** ((lufs + 0.691) / 10)
// The level that US broadcasters keep speech at. The user's volume comes on top, where it is played.
const TARGET = power(-24)
const PAUSE = power(-45)
// How the standard weighs sound for the ear, at 48 kHz: highs count for more, and the lowest lows hardly at all.
const WEIGHTS = [
  [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
  [1, -2, 1, -1.99004745483398, 0.99007225036621],
]
const MOST = 4, LEAST = 1 / 8
// How many seconds of speech the measure looks back on, and how much a voice nobody has heard yet starts with.
const MEMORY_S = 10
const GUESS_S = 0.3

/** How loud each voice was the last time, so that it starts out right. */
const known = new Map<string, number>()

/** Brings one voice's PCM16 to the usual loudness, a piece at a time. */
export class Level {
  private readonly voice: string
  /** The power of the voice's speech so far, and how many seconds of it that is. */
  private power: number
  private seconds: number
  private gain: number
  /** What each weight filter holds over from the last sample. */
  private readonly held = WEIGHTS.map(() => [0, 0])

  constructor(voice: string) {
    this.voice = voice
    this.power = known.get(voice) ?? TARGET
    this.seconds = known.has(voice) ? MEMORY_S : GUESS_S
    this.gain = this.wanted()
  }

  apply(pcm: Buffer): Buffer {
    const count = pcm.length >> 1
    if (!count) return pcm
    let sum = 0, peak = 0
    for (let i = 0; i < count; i++) {
      const sample = pcm.readInt16LE(i * 2) / 32768
      sum += this.weigh(sample) ** 2
      peak = Math.max(peak, Math.abs(sample))
    }
    if (sum / count > PAUSE) {
      const seconds = count / 48_000
      this.power += (sum / count - this.power) * (seconds / (this.seconds + seconds))
      this.seconds = Math.min(MEMORY_S, this.seconds + seconds)
      known.set(this.voice, this.power)
    }
    // From the last gain to the next across the piece, so that a change makes no click.
    const from = this.gain, to = this.gain = Math.min(this.wanted(), 1 / Math.max(peak, 0.01))
    const out = Buffer.alloc(count * 2)
    for (let i = 0; i < count; i++) {
      const sample = pcm.readInt16LE(i * 2) * (from + ((to - from) * i) / count)
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample))), i * 2)
    }
    return out
  }

  private weigh(sample: number) {
    WEIGHTS.forEach(([b0, b1, b2, a1, a2], i) => {
      const held = this.held[i], out = b0 * sample + held[0]
      held[0] = b1 * sample - a1 * out + held[1]
      held[1] = b2 * sample - a2 * out
      sample = out
    })
    return sample
  }

  private wanted() {
    return Math.max(LEAST, Math.min(MOST, Math.sqrt(TARGET / this.power)))
  }
}
