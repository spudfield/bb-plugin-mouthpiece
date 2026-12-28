// A Mouthpiece client for probes: one call over the protocol in PROTOCOL.md, with
// recorded speech as its microphone.
import { readFileSync } from "node:fs"

const FRAME_BYTES = 1920 // 20 ms
const started = Date.now()

export const log = (...args: unknown[]) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s`, ...args)

/** The PCM of a 48 kHz mono PCM16 WAV file. */
export function speech(path: string | URL) {
  const wav = readFileSync(path)
  return wav.subarray(wav.indexOf("data") + 8)
}

export type TalkEvent = { type: string; [key: string]: unknown }

export interface Talk {
  name: string
  events: TalkEvent[]
  send(message: object): void
  /** Plays speech into the call in real time. Resolves once it has all been sent. */
  say(pcm: Buffer): Promise<void>
  /** How many samples of the voice's audio have arrived. */
  received(): number
  /** The voice's audio as samples, from `from` (a sample index) on. */
  samples(from?: number): Int16Array
  /** Resolves with the first event, from now on, that `match` accepts. */
  next(match: (event: TalkEvent) => boolean, timeoutMs?: number): Promise<TalkEvent>
  end(): Promise<void>
}

export function call(name: string, start: object, onEvent: (event: TalkEvent, talk: Talk) => void = () => {}): Talk {
  // Never a default: that would be the BB someone is using.
  const base = process.env.MOUTHPIECE
  if (!base) throw new Error("Set MOUTHPIECE to the address of the BB to call. See DEVELOPING.md.")
  const ws = new WebSocket(base)
  ws.binaryType = "arraybuffer"
  const audio: Buffer[] = []
  let audioBytes = 0
  const waiters = new Set<(event: TalkEvent) => void>()
  const closed = new Promise<void>((resolve) => { ws.onclose = () => { log(name, "closed"); resolve() } })
  const talk: Talk = {
    name,
    events: [],
    send: (message) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)) },
    async say(pcm) {
      // One frame per 20 ms of real time, as a microphone would.
      const begin = performance.now()
      for (let at = 0, frame = 0; at < pcm.length; at += FRAME_BYTES, frame++) {
        if (ws.readyState !== WebSocket.OPEN) return
        ws.send(pcm.subarray(at, at + FRAME_BYTES))
        await new Promise((resolve) => setTimeout(resolve, begin + (frame + 1) * 20 - performance.now()))
      }
    },
    received: () => audioBytes >> 1,
    samples(from = 0) {
      const all = Buffer.concat(audio)
      return new Int16Array(all.buffer, all.byteOffset, all.length >> 1).subarray(from)
    },
    next(match, timeoutMs = 30_000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiters.delete(waiter); reject(new Error(`${name}: timed out`)) }, timeoutMs)
        const waiter = (event: TalkEvent) => { if (match(event)) { clearTimeout(timer); waiters.delete(waiter); resolve(event) } }
        waiters.add(waiter)
      })
    },
    async end() {
      talk.send({ type: "end" })
      await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 3_000))])
    },
  }
  ws.onopen = () => talk.send(start)
  ws.onmessage = (message) => {
    if (typeof message.data !== "string") {
      const chunk = Buffer.from(message.data as ArrayBuffer)
      audio.push(chunk)
      audioBytes += chunk.length
      return
    }
    const event = JSON.parse(message.data) as TalkEvent
    talk.events.push(event)
    // Partial lines are noise in a log: show each finished one.
    if (process.env.VERBOSE || !(event.type === "voice" && !event.done) && !(event.type === "heard" && event.text)) log(name, JSON.stringify(event))
    for (const waiter of [...waiters]) waiter(event)
    onEvent(event, talk)
  }
  return talk
}

/** The median pitch of the voiced parts, in Hz, by autocorrelation on 40 ms windows. */
export function pitch(samples: ArrayLike<number>) {
  const found: number[] = []
  const window = 1920
  for (let at = 0; at + window * 2 < samples.length; at += window) {
    let energy = 0
    for (let i = 0; i < window; i++) energy += samples[at + i] ** 2
    if (Math.sqrt(energy / window) < 800) continue
    let best = 0, bestLag = 0
    for (let lag = 137; lag <= 685; lag++) { // 350 Hz down to 70 Hz
      let sum = 0, norm = 0
      for (let i = 0; i < window; i++) { sum += samples[at + i] * samples[at + i + lag]; norm += samples[at + i + lag] ** 2 }
      const score = sum / Math.sqrt(energy * norm + 1)
      if (score > best) { best = score; bestLag = lag }
    }
    if (best > 0.5) found.push(48000 / bestLag)
  }
  found.sort((a, b) => a - b)
  return found.length ? `${Math.round(found[found.length >> 1])} Hz over ${found.length} windows` : "no voice"
}
