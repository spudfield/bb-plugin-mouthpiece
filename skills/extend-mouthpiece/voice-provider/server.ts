// The smallest voice provider: a plugin that adds a voice to Mouthpiece. It hums a
// note for each word the agent says, and takes any sound the user makes as the
// same request. A real one replaces the two marked parts with a service.
import type { BbPluginApi } from "@get-bb/plugin-sdk"
import { FRAME, provide, SAMPLE_RATE, type SessionOptions, type VoiceProvider, type VoiceSession } from "./provider.ts" // a copy of Mouthpiece's own

const REQUEST = "What did you do last?"
const NOTE_FRAMES = 10 // 200 ms
const QUIET_FRAMES = 40 // the user has finished after 800 ms of quiet

export default function plugin(bb: BbPluginApi) {
  const sessions = new Set<HumSession>()
  const settings = bb.settings.define({
    pitch: { type: "string", label: "Pitch in Hz", description: "How high it hums.", default: "220" },
  })
  const hum: VoiceProvider = {
    id: "hum",
    name: "Hum",
    async status() {
      if (!(Number((await settings.get()).pitch) > 0)) throw new Error("Give Hum a pitch, such as 220, in its settings.")
      return {
        voices: [
          { id: "low", name: "Low", description: "As it is", accent: null, language: null },
          { id: "high", name: "High", description: "An octave up", accent: null, language: null },
        ],
        voice: "low",
      }
    },
    open(options) {
      const session: HumSession = new HumSession(options, async () => Number((await settings.get()).pitch) * (options.voice === "high" ? 2 : 1), () => sessions.delete(session))
      sessions.add(session)
      return session
    },
  }
  provide(bb, hum)
  bb.onDispose(() => { for (const session of sessions) session.fail("Hum was turned off.") })
}

class HumSession implements VoiceSession {
  private readonly o: SessionOptions
  private readonly over: () => void
  private hz = 0
  private closed = false
  /** The words left to hum of the line, those hummed, and how far into the note it is. */
  private left: string[] = []
  private hummed: string[] = []
  private frame = 0
  private quiet = 0
  private line = 0
  private hearing = false

  constructor(options: SessionOptions, pitch: () => Promise<number>, over: () => void) {
    this.o = options
    this.over = over
    pitch().then((hz) => {
      if (this.closed) return
      this.hz = hz
      options.on.live(options.voice ?? "low")
    }, (error: Error) => this.fail(error.message))
  }

  hear(frame: Buffer) {
    if (!this.hz || this.closed) return
    this.hum()
    // Speech to text goes here.
    let peak = 0
    for (let i = 0; i < frame.length; i += 2) peak = Math.max(peak, Math.abs(frame.readInt16LE(i)))
    this.quiet = peak > 2_000 ? 0 : this.quiet + 1
    if (!this.hearing && !this.quiet) {
      this.hearing = true
      this.interrupt()
      this.o.on.cut()
      this.o.on.heard(String(++this.line), REQUEST, false)
    } else if (this.hearing && this.quiet > QUIET_FRAMES) {
      this.hearing = false
      this.o.on.heard(String(this.line), REQUEST, true)
    }
  }

  say(text: string) {
    this.left.push(...text.split(/\s+/).filter(Boolean))
  }

  // Sent as it is played, one frame for each heard, since both take 20 ms.
  private hum() {
    if (!this.left.length) return
    if (!this.frame && !this.hummed.length) this.o.on.speaking("", false)
    // Text to speech goes here.
    const pcm = Buffer.alloc(FRAME * 2)
    for (let i = 0; i < FRAME; i++) {
      const at = this.frame * FRAME + i, fade = Math.sin((Math.PI * at) / (NOTE_FRAMES * FRAME))
      pcm.writeInt16LE(Math.round(6_000 * fade * Math.sin((2 * Math.PI * this.hz * at) / SAMPLE_RATE)), i * 2)
    }
    this.o.on.audio(pcm)
    if (++this.frame < NOTE_FRAMES) return
    this.frame = 0
    this.hummed.push(this.left.shift()!)
    this.o.on.speaking(this.hummed.join(" "), !this.left.length)
    if (!this.left.length) this.hummed = []
  }

  shorten(text: string) {
    this.say(text.split(/(?<=[.!?])\s/).slice(0, 3).join(" "))
  }

  brief(text: string) {
    this.say(text.split(/(?<=[.!?])\s/)[0])
  }

  know() {}

  settle() {}

  private interrupt() {
    if (this.left.length) this.o.on.speaking(this.hummed.join(" "), true)
    this.left = []
    this.hummed = []
    this.frame = 0
  }

  fail(error: string) {
    if (this.closed) return
    void this.close()
    this.o.on.ended(error)
  }

  async close() {
    this.closed = true
    this.over()
  }
}
