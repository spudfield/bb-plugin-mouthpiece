// Browser audio for a call: the microphone out as PCM16 mono 48 kHz frames,
// the voice in through a small jitter buffer. Both run on the audio thread.

import { gain, onVolume } from "./volume"
import type { PlaySound } from "@/indicator"
import { aboveRoom } from "./room"
import { listen, type Sound } from "./sound"

const RATE = 48_000

const WORKLETS = `
class MouthpieceMic extends AudioWorkletProcessor {
  constructor() { super(); this.frame = new Int16Array(960); this.at = 0; this.sum = 0; this.muted = false;
    this.port.onmessage = (e) => { this.muted = e.data.muted }; }
  process(inputs) {
    const input = inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      const s = this.muted ? 0 : Math.max(-1, Math.min(1, input[i]));
      this.sum += s * s;
      this.frame[this.at++] = s * 32767;
      if (this.at === 960) {
        const out = this.frame.slice(0);
        this.port.postMessage({ pcm: out.buffer, level: Math.sqrt(this.sum / 960) }, [out.buffer]);
        this.at = 0; this.sum = 0;
      }
    }
    return true;
  }
}
class MouthpieceSpeaker extends AudioWorkletProcessor {
  constructor() { super(); this.chunks = []; this.head = 0; this.queued = 0; this.playing = false; this.sinceLevel = 0; this.sum = 0;
    this.port.onmessage = (e) => {
      if (e.data === "flush") { this.chunks = []; this.head = 0; this.queued = 0; this.playing = false; return; }
      const chunk = new Int16Array(e.data); this.chunks.push(chunk); this.queued += chunk.length;
    }; }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    // Wait for 60 ms before playing, so network jitter doesn't crackle.
    if (!this.playing && this.queued >= 2880) this.playing = true;
    for (let i = 0; i < out.length; i++) {
      let s = 0;
      if (this.playing && this.chunks.length) {
        const chunk = this.chunks[0];
        s = chunk[this.head++] / 32768;
        this.queued--;
        if (this.head >= chunk.length) { this.chunks.shift(); this.head = 0; }
      } else if (this.playing) { this.playing = false; }
      out[i] = s; this.sum += s * s;
    }
    if ((this.sinceLevel += out.length) >= 1920) {
      this.port.postMessage(Math.sqrt(this.sum / this.sinceLevel)); this.sinceLevel = 0; this.sum = 0;
    }
    return true;
  }
}
registerProcessor("mouthpiece-mic", MouthpieceMic);
registerProcessor("mouthpiece-speaker", MouthpieceSpeaker);
`

// The loudest that sound can be before the soft limit below, against a sample at its fullest.
const HEADROOM = 4

/** The way out for all of Mouthpiece's sound: at the user's volume, and rounded off where that would be too loud to play cleanly. */
function output(ctx: AudioContext) {
  const out = new GainNode(ctx, { gain: gain() / HEADROOM })
  const limit = new WaveShaperNode(ctx, {
    curve: Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * HEADROOM, size = Math.abs(x)
      return size < 0.7 ? x : Math.sign(x) * (0.7 + 0.3 * Math.tanh((size - 0.7) / 0.3))
    }),
  })
  out.connect(limit).connect(ctx.destination)
  return out
}

/** Lets the user hear the volume they picked. */
export function playVolume() {
  const ctx = new AudioContext()
  setTimeout(() => void ctx.close(), START(output(ctx)) * 1_000 + 100)
}

/** Plays a sample of a voice, about as loud as the voice is in a talk. Resolves once it is over, or `signal` stops it. */
export async function playSample(file: Promise<ArrayBuffer>, signal: AbortSignal, onStart: () => void) {
  // Before the file is there, since a browser allows sound only right after a click.
  const ctx = new AudioContext({ sampleRate: RATE })
  try {
    const sound = await ctx.decodeAudioData(await file)
    if (signal.aborted) return
    const speech = sound.getChannelData(0).filter((sample) => Math.abs(sample) > 0.01)
    const loudness = Math.sqrt(speech.reduce((sum, sample) => sum + sample ** 2, 0) / Math.max(1, speech.length))
    const source = new AudioBufferSourceNode(ctx, { buffer: sound })
    source.connect(new GainNode(ctx, { gain: Math.min(4, SPEECH / Math.max(loudness, 0.01)) })).connect(output(ctx))
    await new Promise<void>((resolve) => {
      source.onended = signal.onabort = () => resolve()
      source.start()
      onStart()
    })
  } finally { void ctx.close() }
}

/** How loud speech is in a talk, near enough: level.ts measures it better. */
const SPEECH = 0.075

/** Two soft notes: rising once the voice hears you, falling when it stops. */
const chime = (first: number, second: number): PlaySound => (out) => {
  const ctx = out.context
  const note = (pitch: number, at: number, loudness: number, seconds: number) => {
    const tone = new OscillatorNode(ctx, { frequency: pitch }), gain = new GainNode(ctx, { gain: 0 })
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(loudness, at + 0.006)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    tone.connect(gain).connect(out)
    tone.start(at)
    tone.stop(at + seconds)
  }
  // A brief overtone on each gives it the knock of a wooden bar.
  const struck = (pitch: number, at: number) => { note(pitch * 4, at, 0.025, 0.09); note(pitch, at, 0.14, 0.45) }
  const now = ctx.currentTime + 0.01
  struck(first, now)
  struck(second, now + 0.11)
  return 0.57
}

const D5 = 587.33, A5 = 880
const START = chime(D5, A5), STOP = chime(A5, D5)
const MAX_SOUND_S = 3

/** Plays the indicator's own sound, or else Mouthpiece's. Returns how many seconds it lasts. */
function playSound(to: GainNode, own: PlaySound | undefined, usual: PlaySound) {
  const out = new GainNode(to.context)
  out.connect(to)
  if (!own) return usual(out)
  try { return Math.min(own(out), MAX_SOUND_S) } catch (error) {
    // Another plugin's, and broken.
    console.error("Mouthpiece could not play the indicator's sound", error)
    out.disconnect()
    return playSound(to, undefined, usual)
  }
}

export interface CallAudio {
  play(pcm: ArrayBuffer): void
  flush(): void
  setMuted(muted: boolean): void
  /** Recent loudness of the user's voice and of the agent's, 0 to 1. */
  levels: { mic: number; voice: number }
  /** The sound of each, for an indicator. */
  sounds: { you: Sound; voice: Sound }
  /** Plays the sound for the voice hearing you now: the indicator's `own`, if it has one. */
  started(own?: PlaySound): void
  /** Turns the microphone and the voice off. */
  stop(): void
  /** The same, with the sound for it. */
  stopped(own?: PlaySound): void
}

/** The microphone picked for BB's own voice input, by right-clicking its button. BB has no API for it. Without one, or if it isn't there, the browser uses its default. */
const chosenMicrophone = () => localStorage.getItem("bb.voiceInput.audioInputDeviceId") ?? undefined

/** Opens the microphone and the speaker. `onLost` is told when the microphone goes, as when it is unplugged. */
export async function startAudio(onFrame: (pcm: ArrayBuffer) => void, onLost: () => void): Promise<CallAudio> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { deviceId: { ideal: chosenMicrophone() }, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  // Not when it is stopped here.
  stream.getAudioTracks()[0].onended = onLost
  let ctx: AudioContext | null = null
  let unlisten = () => {}
  const stop = () => {
    unlisten()
    stream.getTracks().forEach((track) => track.stop())
    void ctx?.close()
  }
  try {
    const context = ctx = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" })
    // A browser may suspend it, such as after sleep.
    ctx.onstatechange = () => { if (context.state !== "running" && context.state !== "closed") context.resume().catch(() => {}) }
    const url = URL.createObjectURL(new Blob([WORKLETS], { type: "text/javascript" }))
    await ctx.audioWorklet.addModule(url)
    URL.revokeObjectURL(url)
    const levels = { mic: 0, voice: 0 }
    const mic = new AudioWorkletNode(ctx, "mouthpiece-mic")
    const speaker = new AudioWorkletNode(ctx, "mouthpiece-speaker", { outputChannelCount: [1] })
    const above = aboveRoom()
    let user = 0
    mic.port.onmessage = (event) => {
      user = above(event.data.level)
      levels.mic = event.data.level * user
      onFrame(event.data.pcm)
    }
    speaker.port.onmessage = (event) => { levels.voice = event.data }
    const source = ctx.createMediaStreamSource(stream), ears = { you: ctx.createAnalyser(), voice: ctx.createAnalyser() }
    source.connect(mic)
    source.connect(ears.you)
    const out = output(ctx)
    unlisten = onVolume(() => out.gain.setTargetAtTime(gain() / HEADROOM, context.currentTime, 0.02))
    speaker.connect(out)
    // Before the volume, so that the indicator moves the same at any.
    speaker.connect(ears.voice)
    if (ctx.state === "suspended") await ctx.resume()
    return {
      levels,
      sounds: { you: listen(ears.you, () => user), voice: listen(ears.voice) },
      play: (pcm) => speaker.port.postMessage(pcm, [pcm]),
      flush: () => speaker.port.postMessage("flush"),
      setMuted: (muted) => mic.port.postMessage({ muted }),
      started: (own) => { playSound(out, own, START) },
      stop,
      stopped: (own) => {
        if (context.state !== "running") return stop()
        stream.getTracks().forEach((track) => track.stop())
        speaker.disconnect()
        // And a moment for it to leave the speaker.
        setTimeout(stop, playSound(out, own, STOP) * 1_000 + 100)
      },
    }
  } catch (error) {
    stop()
    throw error
  }
}

/** Why the microphone or the sound didn't start, for the user. */
export function audioProblem(error: unknown) {
  // A browser gives no microphone to a page that came over plain http from another computer.
  if (!navigator.mediaDevices) return "Your browser blocks the microphone on this address. Open BB over https, or on the computer it runs on."
  const { name, message } = error instanceof Error ? error : { name: "", message: String(error) }
  if (name === "NotAllowedError") return "Microphone access is blocked. Allow it for BB in your browser or your system settings, then try again."
  if (name === "NotFoundError") return "No microphone found. Connect one, then try again."
  return `The microphone couldn't start (${message}). Check that it works in another app, then try again.`
}
