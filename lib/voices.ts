// Which voice a call speaks with. The voice is a setting on the user's ChatGPT
// account: a call takes the account's voice when its session starts and keeps
// it for good. So to give each call the voice it asks for, Mouthpiece switches the
// account's voice around each start, one start at a time, and then puts the
// user's own voice back.
import type { PluginKvStorage } from "@get-bb/plugin-sdk"
import type { CodexHost } from "./codex.ts"
import type { Voice } from "../provider.ts"
import { problem } from "./voice.ts"

// The provider labels each voice with its language in English, such as
// "Spanish (Mexico)".
const LANGUAGES: Record<string, string> = {
  Arabic: "ar", Dutch: "nl", English: "en", French: "fr", German: "de", Hindi: "hi", Italian: "it", Japanese: "ja",
  Korean: "ko", Mandarin: "zh", Polish: "pl", Portuguese: "pt", Russian: "ru", Spanish: "es", Turkish: "tr",
}

interface Settings {
  selected: string
  voices: { voice: string; name: string; description: string | null; accent: string | null; previewUrl?: string | null }[]
}

// A write takes about a second to reach new sessions.
const SETTLE_MS = 1_500
const LIST_MS = 5 * 60_000
// The user's own voice and the one the account is on instead, kept while it is,
// so a crash or reload that leaves it switched can be undone.
const SAVED = "switchedVoice"
type Saved = { own: string | null; to: string }

export class Voices {
  /** The user's own voice: what the account is on when Mouthpiece isn't switching it. */
  private own: string | null = null
  /** The account may be on another voice than the user's own. */
  private switched = false
  /** The account's voice as Mouthpiece last read or wrote it. */
  private current: string | null = null
  private lastWrite = 0
  private list: { at: number; voices: Voice[] } | null = null
  /** Where OpenAI keeps each voice's sample. */
  private samples = new Map<string, string>()
  private busy = false
  private waiting: { want: string | null; go: () => void }[] = []
  private readonly codex: CodexHost
  private readonly store: PluginKvStorage
  private readonly log: (message: string) => void

  constructor(codex: CodexHost, store: PluginKvStorage, log: (message: string) => void) {
    this.codex = codex
    this.store = store
    this.log = log
  }

  /** The voices a call may ask for, and the user's own. */
  async status(): Promise<{ voices: Voice[]; own: string | null }> {
    const voices = await this.voices()
    return { voices, own: this.own }
  }

  async sample(voice: string) {
    await this.voices()
    const url = this.samples.get(voice)
    if (!url) throw new Error("This voice has no sample.")
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) }).catch(() => null)
    if (!response?.ok) throw new Error("Couldn't load the sample. Check your internet connection, then try again.")
    return new Uint8Array(await response.arrayBuffer())
  }

  /**
   * Starts a call with the account on the voice it wants: `begin` gets the
   * voice id and resolves once the call's session has started. An unknown or
   * missing voice gets the user's own.
   */
  async start(want: string | null, begin: (voice: string | null) => Promise<void>) {
    await this.lock(want)
    try {
      await begin(await this.switchTo(want))
    } finally {
      await this.unlock()
    }
  }

  /** Puts the user's own voice back if Mouthpiece left the account on another. */
  async recover() {
    const saved = await this.store.get<Saved>(SAVED)
    if (!saved) return
    await this.lock(null)
    try {
      const now = await this.read().catch(() => null)
      // The user has picked another since: that one is theirs.
      if (now && now !== saved.to) return await this.store.delete(SAVED)
      this.log(`The account was left on another voice: putting ${saved.own} back.`)
      this.own = saved.own
      this.switched = true
    } finally {
      await this.unlock()
    }
  }

  /** Waits for any start in progress, then puts the user's own voice back. */
  async close() {
    await this.lock(null)
    if (this.switched) await this.restore()
  }

  private async switchTo(want: string | null) {
    try {
      if (!this.switched) {
        // Theirs as last known. They may have picked another in ChatGPT since.
        if (want === this.own) want = null
        await this.read()
      }
      const voice = await this.resolve(want)
      if (voice && voice !== this.current) {
        await this.store.set(SAVED, { own: this.own, to: voice } satisfies Saved)
        this.switched = true
        await this.write(voice)
      }
      await sleep(this.lastWrite + SETTLE_MS - Date.now())
      return voice
    } catch (error) {
      this.log(`Could not set the call's voice: ${problem(error)}`)
      return null
    }
  }

  private lock(want: string | null) {
    if (!this.busy) {
      this.busy = true
      return Promise.resolve()
    }
    return new Promise<void>((go) => this.waiting.push({ want, go }))
  }

  // Back to the user's own voice, unless the next start wants another: then
  // it may as well go straight there.
  private async unlock() {
    const next = this.waiting[0]
    if (this.switched && !(next && await this.resolve(next.want).catch(() => null) !== this.own)) await this.restore()
    const go = this.waiting.shift()?.go
    if (go) go()
    else this.busy = false
  }

  private async restore() {
    if (!this.own) return
    try {
      if (this.current !== this.own) await this.write(this.own)
      this.switched = false
      await this.store.delete(SAVED)
    } catch (error) {
      this.log(`Could not put the account's voice back to ${this.own}: ${problem(error)}`)
    }
  }

  private async resolve(want: string | null) {
    if (!want) return this.own
    return (await this.voices()).some((voice) => voice.id === want) ? want : this.own
  }

  private async voices() {
    if (!this.list || Date.now() - this.list.at > LIST_MS) await this.read()
    return this.list!.voices
  }

  private async read() {
    const settings = await (await this.codex.get()).call<Settings>("account/voiceSettings/read", {})
    this.list = {
      at: Date.now(),
      voices: settings.voices.map(({ voice, name, description, accent }) => ({
        id: voice, name, description: description ?? null, accent: accent ?? null,
        language: LANGUAGES[accent?.split(/[ (]/)[0] ?? ""] ?? null,
      })),
    }
    this.samples = new Map(settings.voices.flatMap(({ voice, previewUrl }) => previewUrl ? [[voice, previewUrl]] : []))
    if (!this.switched) this.own = this.current = settings.selected
    return settings.selected
  }

  private async write(voice: string) {
    // Unknown until the write answers: a failed one may still have landed.
    this.current = null
    await (await this.codex.get()).call("account/voiceSettings/write", { voice })
    this.current = voice
    this.lastWrite = Date.now()
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
