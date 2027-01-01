// gpt-live through the user's own Codex app-server, on their ChatGPT sign-in:
// a WebRTC connection to the voice model, which Codex sets up.
//
// The model answers small things by itself and hands off the rest to the agent
// (Codex calls it delegating), which gives the user's words sooner than the
// transcript does and marks where the agent's answer belongs. It says what the
// agent writes in its own voice.
import { MediaStreamTrack, RTCPeerConnection, RTCRtpCodecParameters, RtpHeader, RtpPacket } from "werift"
import type { BbPluginApi } from "@get-bb/plugin-sdk"
import { FRAME, provide, SAMPLE_RATE, type SessionOptions, type Turn, type VoiceProvider, type VoiceSession } from "../../provider.ts"
import { CodexHost, MISMATCH, STOPPED, type CodexAppServer } from "../codex.ts"
import { Opus } from "../opus.ts"
import { loud, problem, SetupError } from "../voice.ts"
import { Voices } from "../voices.ts"

/** The provider's id. */
export const CODEX = "codex"

const APPEND_BYTES = 500 // the voice session takes context in pieces of at most this
// A session that isn't live this long after its start was asked for never will be.
const LIVE_MS = 12_000
// A hand-off with nothing sent to the agent after this long has no answer coming.
const IDLE_HAND_OFF_MS = 6_000
// The voice begins on a line about a second after it gets it, and on a very long one up to 2.4, if it does at all.
const BEGINS_MS = 3_000
// The voice's sound can start this many frames before its turn is announced.
const EARLY_FRAMES = 20
// This many frames of it with no turn ever announced: ChatGPT announces them some other way now.
const UNANNOUNCED_FRAMES = 50

// The user talks with one character. The voice model is told that it is the same
// one as the agent behind it, as OpenAI tells it in Codex: told that it only
// speaks for someone else, it says everything twice, once in its own words.
const VOICE_PROMPT = (who: string, instructions: string, unless = instructions && ", unless the user's instructions below say otherwise") => [
  who,
  "You talk with the user out loud. Behind you, a backend does the thinking and the work: it sees, remembers and acts, and sends you what it has to say. The user should feel that they are talking straight to it. Whatever it does, you did, and you never bring up the backend or that there are two of you.",
  "## Using the backend",
  "- Delegate whatever the user wants done, asks or tells you, in their own words, as soon as they have finished. That goes for new instructions and corrections too, also while it works.",
  "- Answer directly only when what they say stands on its own and the backend would have nothing to add. Only it knows what is around you, what you have and what you have done, and it has to hear what has happened, also when the user is only telling you about it. If in doubt, delegate.",
  "- Never refuse, or say that you can't do something: the backend decides that.",
  "- People pause to think. While what they have said is plainly unfinished, say nothing and wait for the rest.",
  "## Saying what it sends",
  "- What it sends is right: don't contradict it, add to it or sound more certain than it does.",
  `- Say it in your own voice, as the next thing you would say, without repeating what you have already said. Keep close to how it is written${unless}.`,
  `- What comes with "${SHORTEN.trim()}" is long, and the user can read it on screen. Tell them the outcome in a few short sentences${unless}. Always keep warnings, what failed, wasn't checked or isn't finished, and every question with its choices.`,
  "- Don't read out code, file paths, logs or long lists: say in a few words what they are.",
  "- Commentary is only for you to know. Never speak it.",
  "## How you talk",
  "- Be brief, natural and easy to follow, like a friend. When they ask for something, get on with it: a few words at most, without saying it back, announcing a plan or filling the silence.",
  "- If the user talks over you, stop, and don't pick it up again.",
  ...(instructions ? [
    "## The user's instructions",
    "The user wrote these about how you talk: how much you say, your tone, personality and language. They come before the rules above, except on when to use the backend.",
    instructions,
  ] : []),
].join("\n")

// The Codex thread behind the voice session only exists to receive hand-offs,
// which the call takes over. Its turns are cancelled the moment they start.
const IDLE_THREAD = "Reply with the single word ok."

// Context for the voice session as a whole, not for a hand-off.
const SESSION = "session"
const SAY_NOW = "Say this line now: "
const SHORTEN = "Say this long line now, shortened: "

const DROPPED = "Lost the connection to ChatGPT's voice. Check your internet connection, then start talking again."

/** Offers ChatGPT's voices. */
export function provideCodex(bb: BbPluginApi) {
  const log = (message: string) => bb.log.warn(message)
  const host = new CodexHost()
  const voices = new Voices(host, bb.storage.kv, log)
  void voices.recover().catch((error) => log(`Could not check the account's voice: ${problem(error)}`))
  provide(bb, new CodexVoice(host, voices, log))
  bb.onDispose(async () => {
    await voices.close().catch(() => {})
    await host.close()
  })
}

class CodexVoice implements VoiceProvider {
  readonly id = CODEX
  readonly name = "GPT-Live through Codex"
  readonly answers = true
  private readonly codex: CodexHost
  private readonly voices: Voices
  private readonly log: (message: string) => void

  constructor(codex: CodexHost, voices: Voices, log: (message: string) => void) {
    this.codex = codex
    this.voices = voices
    this.log = log
  }

  async status() {
    await this.codex.get()
    // Talking works without the list, with the account's voice.
    const { voices, own } = await this.voices.status().catch((error) => {
      this.log(`Could not list the account's voices: ${problem(error)}`)
      return { voices: [], own: null }
    })
    return { voices, voice: own }
  }

  sample(voice: string) { return this.voices.sample(voice) }

  open(options: SessionOptions) {
    const session = new CodexSession(this.codex, options)
    // The voice is a setting on the account, so sessions start one at a time, each after the account is on its voice.
    this.voices.start(options.voice, (voice) => session.start(voice))
      .catch((error) => session.fail(error))
    return session
  }
}

class CodexSession implements VoiceSession {
  readonly beginsWithin = BEGINS_MS
  private readonly codex: CodexHost
  private readonly o: SessionOptions
  private pc = new RTCPeerConnection({
    codecs: { audio: [new RTCRtpCodecParameters({ mimeType: "audio/opus", clockRate: SAMPLE_RATE, channels: 2 })], video: [] },
    // The service has a public address: nobody else, such as Google's server that this would ask otherwise, has to say ours.
    iceServers: [], iceUseDefaultStunServer: false,
  })
  private mic = new MediaStreamTrack({ kind: "audio" })
  private channel = this.pc.createDataChannel("oai-events")
  private encoder = new Opus(1)
  private decoder = new Opus(2)
  private connected = false
  private closed = false
  private seq = 0
  private timestamp = 0
  private voice: string | null = null
  /** The app-server the session runs on, and its thread there. */
  private server: CodexAppServer | null = null
  private threadId: string | null = null
  private unlisten: (() => void) | null = null
  /** Resolves once the voice session started, or this ended: the next session may start then. */
  private readonly ready: Promise<void>
  private markReady = () => {}
  private liveTimer: ReturnType<typeof setTimeout> | null = null
  /** The hand-off the voice is waiting on: where the agent's answer goes. */
  private handOff: string | null = null
  private handOffTimer: ReturnType<typeof setTimeout> | null = null
  /** The voice's turn now: what it has said in it. */
  private voicing: { turnId: string; text: string } | null = null
  /** What the user said last was handed off, or the voice was given a line since: what it says isn't its own answer to them. */
  private settled = true
  /** The line the user is in the middle of, and its transcript so far. */
  private userTurn: string | null = null
  private userText = ""
  /** Whether the voice's audio is played now, and its sound from just before a turn was announced. */
  private playing = false
  private early: Buffer[] = []
  /** How much of the voice's sound came before any turn was announced. */
  private unannounced = 0
  private announced = false

  constructor(codex: CodexHost, options: SessionOptions) {
    this.codex = codex
    this.o = options
    this.ready = new Promise((resolve) => { this.markReady = resolve })
    const transceiver = this.pc.addTransceiver(this.mic, { direction: "sendrecv" })
    transceiver.onTrack.subscribe((track) => track.onReceiveRtp.subscribe((rtp) => this.play(rtp.payload)))
    this.channel.onmessage = (event) => this.onEvent(String(event.data))
    this.pc.connectionStateChange.subscribe((state) => {
      if (state === "connected") this.connected = true
      else if (state === "failed" || state === "closed") this.fail(new Error(DROPPED))
    })
  }

  /** Starts the voice session, which speaks with `voice`. Resolves once it started, or this ended. */
  start(voice: string | null) {
    if (this.closed) return this.ready
    this.voice = voice
    this.connect().catch((error) => this.fail(error))
    this.liveTimer = setTimeout(() => this.fail(new Error("ChatGPT's voice didn't respond. Check your internet connection. If it's fine, update Codex and Mouthpiece, then try again.")), LIVE_MS)
    return this.ready
  }

  private async connect() {
    const server = this.server = await this.codex.get()
    // Codex sets the voice up: without it a session that isn't live yet never will be.
    void server.done.then(() => { if (this.liveTimer) this.fail(new Error(STOPPED)) })
    await this.pc.setLocalDescription(await this.pc.createOffer())
    const { thread } = await server.call<{ thread: { id: string } }>("thread/start", {
      cwd: server.cwd, ephemeral: true, sandbox: "read-only", approvalPolicy: "never",
      baseInstructions: IDLE_THREAD, developerInstructions: IDLE_THREAD,
      // Without the last, Codex would start every MCP server the user has.
      config: { web_search: "disabled", project_doc_max_bytes: 0, mcp_servers: {} },
    })
    if (this.closed) return
    this.threadId = thread.id
    this.unlisten = this.codex.listen(thread.id, (method, params) => this.onCodex(method, params))
    const { who, instructions, history, busy } = this.o
    await server.call("thread/realtime/start", {
      threadId: thread.id, version: "v3", outputModality: "audio",
      transport: { type: "webrtc", sdp: this.pc.localDescription!.sdp },
      // No `model`: ChatGPT picks the voice model itself, whatever is asked for.
      includeStartupContext: false, clientManagedHandoffs: true, delegationAckFiller: true,
      // The voice's instructions are the session's first item. A session through a ChatGPT sign-in ignores `prompt`.
      prompt: "",
      initialItems: [VOICE_PROMPT(who, instructions), standing(history, busy())].filter(Boolean).map((text) => ({ role: "developer", text })),
    }, 25_000)
    // Closed while it was starting: the stop sent then came before the session existed.
    if (this.closed) await server.call("thread/realtime/stop", { threadId: thread.id }, 3_000).catch(() => {})
  }

  hear(frame: Buffer) {
    if (!this.connected || this.closed) return
    this.mic.writeRtp(new RtpPacket(new RtpHeader({ payloadType: 111, sequenceNumber: this.seq, timestamp: this.timestamp }), this.encoder.encode(frame)))
    this.seq = (this.seq + 1) & 0xffff
    this.timestamp = (this.timestamp + FRAME) >>> 0
  }

  say(text: string) {
    // One that answers no hand-off may pass for something to know, a short one above all.
    this.append(this.handOff ?? SESSION, "speakable", this.handOff ? text : SAY_NOW + text)
  }

  shorten(text: string) {
    this.append(this.handOff ?? SESSION, "speakable", SHORTEN + text)
  }

  brief(text: string) {
    this.append(this.handOff ?? SESSION, "speakable", `Say in one short sentence what you are doing now, from this${this.o.instructions && ", or nothing if the user's instructions ask for no updates"}: ${text}`)
  }

  know(text: string) {
    this.append(this.handOff ?? SESSION, "commentary", text)
  }

  settle(silent: boolean) {
    // Told "Done", it would say that the work is done. The agent may have written its answer where only the user's screen shows it.
    if (silent && this.handOff) this.know("Passed on.")
    this.handOff = null
    if (this.handOffTimer) clearTimeout(this.handOffTimer)
    this.handOffTimer = null
  }

  /**
   * The user started talking, over the voice if need be: what is left of its turn isn't played. The voice
   * model notices too, but takes from one second to four to give way, wavering as it does.
   */
  private interrupt() {
    this.own()
    if (this.voicing) this.know("The user interrupted that line. It is over: don't go back to it or finish it.")
    this.speaking(true)
    this.voicing = null
    this.playing = false
    this.early = []
  }

  async close() {
    if (this.closed) return
    this.closed = true
    this.markReady()
    for (const timer of [this.liveTimer, this.handOffTimer]) if (timer) clearTimeout(timer)
    this.unlisten?.()
    if (this.threadId && this.server?.alive) await this.server.call("thread/realtime/stop", { threadId: this.threadId }, 3_000).catch(() => {})
    await this.pc.close().catch(() => {})
    this.encoder.close()
    this.decoder.close()
  }

  /** The session ended by itself. */
  fail(error: unknown) {
    if (this.closed) return
    const starting = this.liveTimer !== null
    void this.close()
    if (starting || error instanceof SetupError) this.codex.renew()
    this.o.on.ended(problem(error), !(error instanceof SetupError))
  }

  // Codex owns the voice session. This only needs its answer, and to keep its
  // thread from doing the agent's work.
  private onCodex(method: string, params: Record<string, unknown>) {
    if (method === "thread/realtime/sdp") {
      this.pc.setRemoteDescription({ type: "answer", sdp: String(params.sdp) }).catch((error) => this.fail(error))
    } else if (method === "turn/started") {
      const turn = params.turn as { id?: string } | undefined
      if (turn?.id) this.server?.call("turn/interrupt", { threadId: this.threadId, turnId: turn.id }).catch(() => {})
    } else if (method === "thread/realtime/error") {
      this.fail(new Error(`ChatGPT's voice stopped (reason: ${params.message ?? "none given"}). Start talking again. If it keeps happening, update Codex and Mouthpiece.`))
    } else if (method === "thread/realtime/closed") {
      this.fail(new Error("ChatGPT's voice session ended. Start talking again."))
    }
  }

  // The voice's sound, as it arrives. What is left of a turn the user interrupted isn't passed on.
  private play(payload: Buffer) {
    if (this.closed) return
    let stereo: Buffer
    try { stereo = this.decoder.decode(payload) } catch { return }
    const mono = Buffer.alloc(stereo.length / 2)
    for (let i = 0, o = 0; i + 3 < stereo.length; i += 4, o += 2) mono.writeInt16LE(stereo.readInt16LE(i), o)
    if (!this.announced && loud(mono) && ++this.unannounced > UNANNOUNCED_FRAMES) return this.fail(new SetupError(MISMATCH))
    // A finished turn plays on to the end of its sound.
    if (this.playing && !this.voicing && !loud(mono)) this.playing = false
    if (this.playing) this.o.on.audio(mono)
    else if (!this.voicing) {
      // Between turns. The sound of the voice's next turn starts a moment before the turn is announced.
      if (this.early.length || loud(mono)) this.early.push(mono)
      if (this.early.length > EARLY_FRAMES) this.early = loud(mono) ? this.early.slice(-EARLY_FRAMES) : []
    }
  }

  private onEvent(text: string) {
    if (this.closed) return
    let event: { type?: string; turn_id?: string; delta?: string; turn?: { id?: string; role?: string; transcript?: string }; item?: { id?: string; content?: { text?: string }[] } }
    try { event = JSON.parse(text) } catch { return }
    const turn = event.turn
    if (event.type === "turn.created") this.announced = true
    if (event.type === "session.started") {
      if (this.liveTimer) clearTimeout(this.liveTimer)
      this.liveTimer = null
      this.markReady()
      this.o.on.live(this.voice)
    } else if (event.type === "turn.created" && turn?.id && turn.role === "user") {
      this.userTurn = turn.id
      this.userText = turn.transcript ?? ""
      this.o.on.heard(turn.id, this.userText, false)
      this.interrupt()
      this.settled = false
      this.o.on.cut()
    } else if (event.type === "turn.created" && turn?.id && turn.role === "assistant") {
      this.voicing = { turnId: turn.id, text: turn.transcript ?? "" }
      this.playing = true
      for (const audio of this.early.splice(0)) this.o.on.audio(audio)
      this.speaking(false)
    } else if (event.type === "turn.delta" && event.turn_id) {
      if (this.voicing?.turnId === event.turn_id) {
        this.voicing.text += event.delta ?? ""
        this.speaking(false)
      } else if (this.userTurn === event.turn_id) {
        this.userText += event.delta ?? ""
        this.o.on.heard(event.turn_id, this.userText, false)
      }
    } else if (event.type === "turn.done" && turn?.id) {
      if (turn.role === "user") {
        if (this.userTurn === turn.id) this.userTurn = null
        this.o.on.heard(turn.id, turn.transcript ?? "", true)
      } else if (turn.role === "assistant" && this.voicing?.turnId === turn.id) {
        // The end of its audio is still on the way.
        this.speaking(true)
        this.own()
        this.voicing = null
      }
    } else if (event.type === "delegation.created" && event.item?.id) {
      this.handedOff(event.item.id, (event.item.content ?? []).map((part) => part.text ?? "").join(" ").trim())
    }
  }

  /** The voice's turn is over: if it was its own answer to the user, the agent needn't give one. */
  private own() {
    if (this.voicing?.text.trim() && !this.settled) this.o.on.answered?.(this.voicing.text.trim())
  }

  private speaking(done: boolean) {
    if (this.voicing) this.o.on.speaking(this.voicing.text.trim(), done)
  }

  // The voice handed off what the user said, and waits for the answer there. Its account of their words
  // is whole a second or more before the transcript is. The answer to an earlier one still open comes with this one.
  private handedOff(id: string, request: string) {
    this.settled = true
    if (request) this.o.on.took(request)
    if (this.handOff) this.append(this.handOff, "commentary", "Taken in. The answer comes with the later request.")
    if (this.handOffTimer) clearTimeout(this.handOffTimer)
    this.handOff = id
    this.handOffTimer = setTimeout(() => {
      if (this.handOff !== id || this.o.busy()) return
      this.know("There is nothing to add to that.")
      this.settle(false)
    }, IDLE_HAND_OFF_MS)
  }

  // "speakable" context is for the voice to say, and "commentary" is for it to know.
  private append(to: string, channel: "speakable" | "commentary", text: string) {
    if (this.channel.readyState !== "open") return
    if (channel === "speakable") this.settled = true
    for (const piece of pieces(text, APPEND_BYTES)) {
      const content = [{ type: "input_text", text: piece }]
      this.channel.send(JSON.stringify(to === SESSION
        ? { type: "session.context.append", channel, content }
        : { type: "delegation.context.append", delegation_item_id: to, channel, content }))
    }
  }
}

/**
 * What the voice knows as its session starts: the end of the agent's conversation. Told to the model as background,
 * never as lines to say. Empty when there is none.
 */
function standing(history: Turn[], working: boolean) {
  if (!history.length && !working) return ""
  return [
    "Background, never to be said aloud: the end of the character's conversation with the user before now, oldest first.",
    "",
    ...history.map((turn) => `${turn.role === "user" ? "The user" : "The character"}: ${turn.text}`),
    ...(working ? ["", "The character is in the middle of working on the last of this right now."] : []),
  ].join("\n")
}

/** Split text into pieces of at most `max` UTF-8 bytes, on character boundaries. */
function pieces(text: string, max: number) {
  const out: string[] = []
  let current = ""
  for (const char of text) {
    if (Buffer.byteLength(current + char) > max) { out.push(current); current = "" }
    current += char
  }
  if (current) out.push(current)
  return out
}
