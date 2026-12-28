// Sample rates: Mouthpiece and its clients use 48 kHz. A provider's service may use another.

/** Something that changes sound from one rate to another, or null when they are the same. */
export function between(from: number, to: number) {
  let a = from, b = to
  while (b) [a, b] = [b, a % b]
  return from === to ? null : new Resampler(to / a, from / a)
}

/** Changes the rate of a stream of PCM16 by `up / down`, a piece at a time. */
class Resampler {
  private readonly up: number
  private readonly down: number
  /** A low-pass filter that keeps what both rates can carry. */
  private readonly taps: Float64Array
  /** The last samples taken in, which the next ones are filtered with. */
  private past: Int16Array
  /** Where the next sample out is, counted at `up` times the rate in, from the first of `past`. */
  private at: number

  constructor(up: number, down: number) {
    this.up = up
    this.down = down
    const wide = Math.max(up, down), half = wide * 12
    this.taps = Float64Array.from({ length: half * 2 + 1 }, (_, i) => {
      const x = ((i - half) * 0.92) / wide
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
      return (sinc * 0.92 * up / wide) * (0.5 + 0.5 * Math.cos((Math.PI * (i - half)) / (half + 1)))
    })
    this.past = new Int16Array(Math.ceil(this.taps.length / up))
    this.at = this.past.length * up
  }

  push(pcm: Buffer): Buffer {
    const all = new Int16Array(this.past.length + (pcm.length >> 1))
    all.set(this.past)
    for (let i = 0; i < pcm.length >> 1; i++) all[this.past.length + i] = pcm.readInt16LE(i * 2)
    const out: number[] = []
    for (; this.at < all.length * this.up; this.at += this.down) {
      let sum = 0
      for (let k = Math.floor(this.at / this.up), t = this.at - k * this.up; k >= 0 && t < this.taps.length; k--, t += this.up) sum += all[k] * this.taps[t]
      out.push(Math.max(-32768, Math.min(32767, Math.round(sum))))
    }
    const used = all.length - this.past.length
    this.past = all.slice(used)
    this.at -= used * this.up
    const bytes = Buffer.alloc(out.length * 2)
    out.forEach((sample, i) => bytes.writeInt16LE(sample, i * 2))
    return bytes
  }
}
