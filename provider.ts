// What a voice provider is, and how it joins Mouthpiece. Mouthpiece brings two, ChatGPT and Gemini Live.
// Any other BB plugin can add its own: copy this file into it and call
// `provide`. See skills/extend-mouthpiece/SKILL.md.
import type { BbPluginApi } from "@get-bb/plugin-sdk"

export const SAMPLE_RATE = 48_000
/** 20 ms of audio at that rate: PCM, signed 16-bit little-endian, mono. */
export const FRAME = 960
export const FRAME_BYTES = FRAME * 2

export interface Voice {
  id: string
  name: string
  description: string | null
  accent: string | null
  /** Its ISO 639 code, such as "en" or "fil", when the voice is made for one language. */
  language: string | null
  /** Shown only when the user searches or asks for all voices. For a long list: mark all but the best 30 or so of a language. */
  more?: boolean
}

/** A source of live voices: one service's model. */
export interface VoiceProvider {
  /** Never changes: the user's choice of provider and of its voices is saved under it. */
  readonly id: string
  /** What the user picks it by in Mouthpiece's settings, such as "ChatGPT". */
  readonly name: string
  /** The sample rates of the sound it takes and of the sound it gives. 48,000 when left out. Mouthpiece converts. */
  readonly hears?: number
  readonly speaks?: number
  /** Its voice answers small things by itself. It says which with `answered`, and hands off the rest with `took`: what the user said waits for either. */
  readonly answers?: boolean
  /**
   * The voices to choose from, and the one used when none is chosen. Rejects when talking could not
   * start now, with a sentence the user can act on, such as "Add your Acme API key in Acme Voice's settings."
   *
   * `locale` is the user's, such as "en-US", when it is known: the voice used when none is chosen should speak that language.
   */
  status(locale?: string): Promise<{ voices: Voice[]; voice: string | null }>
  /** A few seconds of one of its voices, as a sound file that browsers play, such as MP3 or WAV. With this, the user can hear each voice before picking it. */
  sample?(voice: string): Promise<Uint8Array>
  /** Starts a session. It reports `live` once it hears the user, or `ended` if it never does. */
  open(options: SessionOptions): VoiceSession
}

export interface SessionOptions {
  /** A voice id from the provider's status, or null for its default. */
  voice: string | null
  /** How the user wants the voice to talk, in their own words, or "". A provider that only reads aloud ignores it. */
  instructions: string
  /** Who the agent is, said to it ("You are a coding agent working in …"). */
  who: string
  /** The end of the agent's conversation with the user, oldest first, with long messages shortened. */
  history: Turn[]
  /** Whether the agent is in the middle of a turn now, or is about to be given what the user just said. */
  busy(): boolean
  on: VoiceEvents
}

/** One message of the agent's conversation. */
export type Turn = { role: "user" | "agent"; text: string }

/** What a session tells Mouthpiece. */
export interface VoiceEvents {
  /** The voice hears the user now, and speaks with `voice`: its id, or null if unknown. */
  live(voice: string | null): void
  /**
   * The session is over, with `error` when nobody ended it: what went wrong and what the user can do about it. `retry`
   * when another try may go better, as after a dropped connection: Mouthpiece then starts once more, if this one never went live.
   */
  ended(error?: string, retry?: boolean): void
  /**
   * The user's line so far, as it is transcribed, under an id that each new line changes. Called as soon as they begin to talk,
   * with "" if there are no words yet: the agent's lines wait while they talk. `done` once the line is over: the agent is given it after a moment,
   * unless the user goes on. Every line gets there, also one that turned out to have no words.
   */
  heard(line: string, text: string, done: boolean): void
  /** The user's whole line as the voice model took it, when that comes ahead of the transcript. It means that they are done, as `done` does. */
  took(text: string): void
  /** The voice answered what the user just said by itself, with these words: the agent is given both with the next thing they say, or as the talk ends. */
  answered?(reply: string): void
  /** The user started talking, or the voice cut itself off: nothing more of what it was saying is to be played. */
  cut(): void
  /** The voice's sound, to play: a whole number of samples of PCM, at the rate it `speaks`. As loud as it comes: Mouthpiece brings every voice to the same loudness. */
  audio(pcm: Buffer): void
  /** The line the voice is speaking, as it speaks: from its first sound, with "" if the words aren't known yet. `done` once it finished or was cut off: the next line waits for that. */
  speaking(text: string, done: boolean): void
}

/**
 * One live voice, from `open` until it is closed.
 *
 * Mouthpiece gives it one line (`say`, `shorten` or `brief`) at a time, and only while neither the user nor the voice is talking, as `heard`
 * and `speaking` have it. A line that the voice doesn't begin on is given once more. `hear`, `settle` and `close` may be called before it is live.
 */
export interface VoiceSession {
  /** A line this voice hasn't begun on after this many milliseconds it never will: it is given again then. 5,000 when left out. */
  readonly beginsWithin?: number
  /** 20 ms of the user's microphone, or of silence, every 20 ms of real time, at the rate the provider `hears`. Those that come before the session is live can be dropped. */
  hear(frame: Buffer): void
  /** A line of the agent's, to say aloud as written. */
  say(text: string): void
  /**
   * A long line of the agent's, to say shorter: its opening close to how it is written, then the rest in a few short sentences. Warnings,
   * failures, decisions and questions stay in. The user's instructions can ask for all of it. A provider that only reads aloud says its first few sentences.
   */
  shorten(text: string): void
  /** A message the agent wrote while working, to tell in one short sentence. A provider that only reads aloud says its first sentence. */
  brief(text: string): void
  /** Something for the voice to know and never say. It comes right before a line. A provider that only reads aloud ignores it. */
  know(text: string): void
  /** The agent's turn is over, with nothing more to say when `silent`: the voice stops waiting for it. */
  settle(silent: boolean): void
  /** Ends the session. Nothing is reported after this. */
  close(): Promise<void>
}

/**
 * Offers a provider in Mouthpiece's settings for as long as this plugin is on. Mouthpiece may load before or after it. The
 * plugin ends its own sessions when it is turned off, with `bb.onDispose`.
 */
export function provide(bb: BbPluginApi, provider: VoiceProvider) {
  // So that Mouthpiece can link to this plugin's settings.
  const offered = Object.assign(provider, { pluginId: bb.pluginId })
  registered().add(offered)
  bb.onDispose(() => { registered().delete(offered) })
}

/** A provider, and the plugin it comes from. */
export type Offered = VoiceProvider & { pluginId?: string }

/** Every provider now on, by id. Of two with the same one, the latest. */
export const providers = () => new Map([...registered()].map((provider) => [provider.id, provider]))

/** BB runs its plugins in one process, so they share this. The number changes if this file ever does in a way that breaks a provider. */
function registered(): Set<Offered> {
  const shared = globalThis as { [key: symbol]: Set<Offered> | undefined }
  return shared[Symbol.for("bb-plugin-mouthpiece.voice-providers.1")] ??= new Set()
}
