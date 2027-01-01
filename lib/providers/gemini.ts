// Gemini Live 1, with the user's own API key, over a WebSocket. It answers small things by itself
// and calls a function to hand off the rest. The agent's first line goes back as the function's result, later ones as text messages.
//
// Not Gemini Live Duplex 1: it takes no text during a talk. Given the lines as answers to
// functions it calls, it left most of them unsaid and made up its own (tried 2026-12-27).
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { BbPluginApi } from "@get-bb/plugin-sdk"
import { provide, type SessionOptions, type Turn, type VoiceSession } from "../../provider.ts"
import { GEMINI_API, geminiSample, geminiVoices, KEY_REFUSED } from "../gemini-voices.ts"

export const THINKING = ["minimal", "low", "medium", "high"] as const
export type Thinking = typeof THINKING[number]
const DEFAULT_VOICE = "en-us-fola"

const SAY = "(Say this line now) "
const SHORTEN = "(Say this long line now, shortened) "
// The label is what Gemini follows, so it has to leave room for what the user wrote.
const SHORTEN_UNLESS = "(Say this long line now, shortened, or in full if the user's wishes ask for that) "
const TELL = "(Say this now, in one short sentence) "
const KNOW = "(Only for you to know) "
const LIVE_MS = 12_000
/** The sample rates Gemini hears and speaks at. */
const HEARS = 16_000, SPEAKS = 24_000
const HEARD_BYTES = HEARS / 10 * 2 // 100 ms, as Google asks for
const FRAME_BYTES = SPEAKS / 50 * 2 // 20 ms
const LOST = "Lost the connection to Gemini. Check your internet connection, then start talking again."

/** How the voice hands off what the user said. Its result is the agent's first line. */
const DELEGATE = {
  type: "function", name: "delegate",
  description: "Passes what the user said to the backend, which thinks, sees, remembers and acts. Its answer comes back as the result.",
  parameters: { type: "object", properties: { request: { type: "string", description: "What the user said, in their own words" } }, required: ["request"] },
}

const PROMPT = (who: string, instructions: string) => [
  who,
  "You talk with the user out loud. Behind you, a backend does the thinking and the work: it sees, remembers and acts, and sends you what it has to say. The user should feel that they are talking straight to it. Whatever it does, you did, and you never bring up the backend or that there are two of you.",
  "## Using the backend",
  "- Call delegate with whatever the user wants done, asks or tells you, in their own words, as soon as they have finished. That goes for new instructions and corrections too, also while it works.",
  "- Answer directly only when what they say stands on its own and the backend would have nothing to add. Only it knows what is around you, what you have and what you have done, and it has to hear what has happened, also when the user is only telling you about it. If in doubt, delegate.",
  "- Never refuse, or say that you can't do something: the backend decides that.",
  "- Until its answer comes, say a few natural words at most. Don't guess at the answer.",
  "## Saying what it sends",
  "- Every text message is from the backend, never from the user. What is in parentheses tells you what to do, and is never said.",
  `- After "${SAY.trim()}" comes something to say. Say it in your own voice, as the next thing you would say, without repeating what you have already said. Keep close to how it is written: don't contradict it, add to it or sound more certain than it does.`,
  `- What comes after "${(instructions ? SHORTEN_UNLESS : SHORTEN).trim()}" is long, and the user can read it on screen. Tell them the outcome in a few short sentences. Always keep warnings, what failed, wasn't checked or isn't finished, and every question with its choices.`,
  "- Don't read out code, file paths or long lists: say in a few words what they are.",
  `- After "${TELL.trim()}" comes what you are doing: tell it in one short sentence.`,
  `- What comes after "${KNOW.trim()}" is only for you to know. Never say it or react to it.`,
  "## How you talk",
  "- Be brief, natural and easy to follow, like a friend. When they ask for something, get on with it: a few words at most, without saying it back, announcing a plan or filling the silence.",
  "- If the user talks over you, stop, and don't pick it up again.",
  ...(instructions ? [`## The user's instructions\nThe user wrote these about how you talk: how much you say, your tone, personality and language. They come before the rules above, except on when to use the backend.\n${instructions}`] : []),
].join("\n")

/** What Gemini sends. Only what is used here. */
type Event = {
  event_type?: string
  interaction_id?: string; interaction?: { id?: string }
  data?: string
  transcript_id?: string; source?: string; transcription_type?: string; text?: string
  call_id?: string; name?: string; arguments?: { request?: string }
  error?: { code?: string; message?: string }
}
type Line = { id: string; user: boolean; text: string; interim: string }

/** The user's Gemini key and thinking level. They are not among the settings BB draws: it would show them to everyone, also with another voice. */
export class GeminiSettings {
  private readonly bb: BbPluginApi

  constructor(bb: BbPluginApi) {
    this.bb = bb
  }

  // Kept as BB keeps a plugin's secrets: a file that only the user can read.
  private file() {
    return join(this.bb.storage.experimental_directory(), "gemini-api-key")
  }

  key() {
    try { return readFileSync(this.file(), "utf8").trim() } catch { return "" }
  }

  setKey(key: string) {
    if (!key.trim()) return rmSync(this.file(), { force: true })
    writeFileSync(this.file(), key.trim(), { mode: 0o600 })
    // The mode above is only for a new file.
    chmodSync(this.file(), 0o600)
  }

  async thinking(): Promise<Thinking> {
    const saved = await this.bb.storage.kv.get<string>("gemini.thinking")
    return THINKING.find((level) => level === saved) ?? "minimal"
  }

  async setThinking(level: Thinking) {
    await this.bb.storage.kv.set("gemini.thinking", level)
  }
}

/** Offers Gemini's voices. */
export function provideGemini(bb: BbPluginApi, settings: GeminiSettings) {
  const key = () => {
    const key = settings.key()
    if (!key) throw new Error("Add your Gemini API key in Mouthpiece's settings.")
    return key
  }
  provide(bb, {
    id: "gemini-live",
    name: "Gemini Live 1",
    hears: HEARS,
    speaks: SPEAKS,
    answers: true,
    async status(locale = "en") {
      const voices = await geminiVoices(key()), language = locale.split("-")[0]
      if (language === "en") return { voices, voice: DEFAULT_VOICE }
      // From their country, if there is one: ids begin with the locale.
      const own = voices.find(({ id }) => id.startsWith(`${locale.toLowerCase()}-`)) ?? voices.find((voice) => voice.language === language)
      return { voices, voice: own?.id ?? DEFAULT_VOICE }
    },
    sample: async (voice) => geminiSample(key(), voice),
    open(options) {
      const session = new GeminiSession(options)
      settings.thinking().then((level) => session.start(key(), level)).catch((error: Error) => session.fail(error.message))
      return session
    },
  })
}

class GeminiSession implements VoiceSession {
  private readonly o: SessionOptions
  private socket: WebSocket | null = null
  private key = ""
  private id: string | null = null
  private live = false
  private closed = false
  private liveTimer: ReturnType<typeof setTimeout> | null = null
  private heard = Buffer.alloc(0)
  /** Gemini's sound that hasn't been played yet. */
  private sound = Buffer.alloc(0)
  private lines = new Map<string, Line>()
  /** The voice's turn now: its words, and whether all its sound has come. */
  private voicing: { text: string; whole: boolean } | null = null
  /** What the next line comes with. */
  private known = ""
  /** The hand-offs that wait for the agent's answer. */
  private calls: string[] = []
  /** What the user said last was handed off, or the voice was given a line since: what it says isn't its own answer to them. */
  private settled = true

  constructor(options: SessionOptions) {
    this.o = options
  }

  start(key: string, thinking: Thinking) {
    if (this.closed) return
    this.key = key
    this.liveTimer = setTimeout(() => this.fail("Gemini didn't respond. Check your internet connection, then try again.", true), LIVE_MS)
    const { who, instructions, history, busy, voice } = this.o
    this.connect({
      event_type: "interaction.create", model: "gemini-live-1", store: false,
      system_instruction: PROMPT(who, instructions) + (busy() ? "\n\nThe character is in the middle of working on what the user last asked." : ""),
      ...(history.length ? { input: history.map(step), input_mode: "silent" } : {}),
      tools: [DELEGATE],
      generation_config: {
        thinking_level: thinking,
        speech_config: [{ voice: voice ?? DEFAULT_VOICE }],
        audio_config: { input_stream: `audio/pcm;rate=${HEARS}` },
      },
    })
  }

  private connect(first: object) {
    // Node's WebSocket takes headers, which the type leaves out. In the address, the key could end up in a log.
    const socket = this.socket = new WebSocket(`wss://${GEMINI_API}/interactions/live`, { headers: { "x-goog-api-key": this.key } } as never)
    socket.binaryType = "arraybuffer"
    socket.onopen = () => socket.send(JSON.stringify(first))
    socket.onmessage = ({ data }) => {
      if (socket !== this.socket) return
      let message: Event & { events?: Event[] }
      try { message = JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString()) } catch { return }
      for (const event of message.events ?? [message]) this.onEvent(event)
    }
    socket.onclose = ({ reason }) => { if (socket === this.socket) this.fail(reason ? said(reason) : LOST, !reason) }
  }

  private send(event: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(event))
  }

  // Called every 20 ms of real time, so it also paces the voice.
  hear(frame: Buffer) {
    if (!this.live || this.closed) return
    this.heard = Buffer.concat([this.heard, frame])
    if (this.heard.length >= HEARD_BYTES) {
      this.send({ event_type: "input.audio.append", data: this.heard.toString("base64") })
      this.heard = Buffer.alloc(0)
    }
    this.play()
  }

  private play() {
    // It is done once it was played, not once it came.
    if (!this.sound.length) return void (this.voicing?.whole && this.spoke())
    this.o.on.audio(this.sound.subarray(0, FRAME_BYTES))
    this.sound = this.sound.subarray(FRAME_BYTES)
  }

  say(text: string) {
    this.tell(SAY + text)
  }

  shorten(text: string) {
    this.tell((this.o.instructions ? SHORTEN_UNLESS : SHORTEN) + text)
  }

  brief(text: string) {
    this.tell(TELL + text)
  }

  know(text: string) {
    this.known += `${KNOW}${text}\n`
  }

  settle() {
    // While a hand-off waits, Gemini fills the silence and leaves later lines unsaid. Told "Done", it would say that the work is done.
    for (const call of this.calls.splice(0)) this.result(call, `${KNOW}Passed on.`)
  }

  private tell(text: string) {
    text = this.known + text
    this.known = ""
    this.settled = true
    const call = this.calls.pop()
    for (const earlier of this.calls.splice(0)) this.result(earlier, "The answer comes with the later request.")
    if (call) this.result(call, text)
    else this.send({ event_type: "input", content: [{ type: "text", text }], mode: "queue" })
  }

  private result(call_id: string, result: string) {
    this.send({ event_type: "function_result", call_id, name: DELEGATE.name, is_error: false, result })
  }

  /** The voice's turn is over. */
  private spoke() {
    if (!this.voicing) return
    this.o.on.speaking(this.voicing.text, true)
    if (this.voicing.text && !this.settled) this.o.on.answered?.(this.voicing.text)
    this.voicing = null
  }

  /** The user talks over it. */
  private interrupt() {
    if (!this.voicing) return
    this.sound = Buffer.alloc(0)
    this.spoke()
    this.o.on.cut()
  }

  private onEvent(event: Event) {
    if (this.closed) return
    switch (event.event_type) {
      case "interaction.created":
      case "interaction.connected":
        this.id ??= event.interaction_id ?? event.interaction?.id ?? null
        if (this.live) return
        this.live = true
        if (this.liveTimer) clearTimeout(this.liveTimer)
        return this.o.on.live(this.o.voice ?? DEFAULT_VOICE)
      case "interaction.requires_reconnection":
        // Google is about to restart the server the talk is on. The talk itself goes on.
        if (!this.id) return
        this.socket?.close()
        return this.connect({ event_type: "interaction.connect", id: this.id })
      case "output.audio.start":
        this.spoke()
        this.voicing = { text: "", whole: false }
        return this.o.on.speaking("", false)
      case "output.audio.append":
        // What still comes of a turn the user cut off isn't played.
        if (this.voicing && event.data) this.sound = Buffer.concat([this.sound, Buffer.from(event.data, "base64")])
        return
      case "output.audio.stop":
        if (this.voicing) this.voicing.whole = true
        return
      case "output.interrupted":
        return this.interrupt()
      case "output.transcript.start":
        if (!event.transcript_id) return
        this.lines.set(event.transcript_id, { id: event.transcript_id, user: event.source === "user", text: "", interim: "" })
        if (event.source !== "user") return
        this.o.on.heard(event.transcript_id, "", false)
        this.interrupt()
        this.settled = false
        return
      case "function_call":
        if (!event.call_id) return
        this.calls.push(event.call_id)
        this.settled = true
        if (event.arguments?.request) this.o.on.took(event.arguments.request)
        return
      case "output.transcript.delta":
      case "output.transcript.stop":
        return this.transcribed(event)
      case "error":
        return this.fail(said(event.error?.message ?? "", event.error?.code))
      case "interaction.completed":
      case "interaction.cancelled":
        return this.fail("Gemini ended the talk. Start talking again.")
    }
  }

  private transcribed({ event_type, transcript_id, transcription_type, text = "" }: Event) {
    const line = this.lines.get(transcript_id ?? "")
    if (!line) return
    const done = event_type === "output.transcript.stop"
    if (done) this.lines.delete(line.id)
    else if (transcription_type === "interim") line.interim = text
    else { line.text += text; line.interim = "" }
    // Gemini sometimes writes marks of its own at the end of what it says.
    const all = (line.text + line.interim).split(/<(?:start_of_turn|unknown)/)[0].trim()
    if (line.user) {
      this.o.on.heard(line.id, all, done)
      // It makes no second hand-off while one waits for its answer, though it talks as if it had.
      if (!done || !all || !this.calls.length) return
      this.settled = true
      return this.o.on.took(all)
    }
    if (!this.voicing) return
    this.voicing.text = all
    this.o.on.speaking(all, false)
  }

  fail(error: string, retry = false) {
    if (this.closed) return
    void this.close()
    this.o.on.ended(error, retry)
  }

  async close() {
    if (this.closed) return
    this.closed = true
    if (this.liveTimer) clearTimeout(this.liveTimer)
    const socket = this.socket
    if (socket?.readyState === WebSocket.OPEN) {
      // Google charges until the talk is ended or its socket closes.
      this.send({ event_type: "interaction.complete" })
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1_000)
        socket.onclose = () => { clearTimeout(timer); resolve() }
      })
    }
    socket?.close()
  }
}

/** One message of the conversation so far, as Gemini takes it. */
const step = ({ role, text }: Turn) => ({
  type: role === "user" ? "user_input" : "model_output",
  content: [{ type: "text", text }],
})

/** Google's error, as something the user can act on. */
function said(message: string, code?: string) {
  if (/api key/i.test(message)) return KEY_REFUSED
  if (/rate.?limit|quota|too.?many|exhausted/i.test(`${code} ${message}`)) return `Your Gemini API key is at its limit (Google says: ${message || code}). Wait a while, or check its limits in Google AI Studio.`
  return `Gemini stopped: ${message || code || "it gave no reason"}`
}

