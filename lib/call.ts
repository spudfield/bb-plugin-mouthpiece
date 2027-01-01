// One voice call: the client's audio in and out, the agent the voice speaks
// for, and a voice session with whichever provider the user chose.
//
// The voice is the agent's mouth. Everything the user says goes to the agent
// in their own words, as an ordinary message, and what the agent says comes back
// for the voice to speak. How a provider's model is kept to that is the
// provider's business (see provider.ts).
//
// The client streams raw audio, PCM16 mono at 48 kHz both ways, and hears
// about the call as JSON events (see PROTOCOL.md).
import { FRAME_BYTES, SAMPLE_RATE, type SessionOptions, type Turn, type VoiceProvider, type VoiceSession } from "../provider.ts"
import { Level } from "./level.ts"
import { Lines } from "./lines.ts"
import { between } from "./rates.ts"
import { aboveRoom } from "./room.ts"
import { spokenNote } from "./spoken.ts"
import { level, loud, middleOut, problem, spoken, trim, words } from "./voice.ts"

const MAX_MIC_BACKLOG = FRAME_BYTES * 10 // drop audio older than 200 ms
const MIC_PREBUFFER = FRAME_BYTES * 2 // after running dry, wait for 40 ms of audio, so jitter doesn't chop speech
const MAX_RESULT_CHARS = 4_000
// How much of each message of the agent's conversation the voice is told as it starts.
const MAX_TURN_CHARS = 700
// An answer of more words than this, about 20 seconds of talk, is said shorter.
const LONG_WORDS = 60
const CONNECT_MS = 30_000
// How many of the user's latest lines are kept: a line's end can come after they began the next ones.
const RECENT_LINES = 8
// The user's words go to the agent once they have been quiet this long, so that a pause to think doesn't
// split what they say in two: sooner when the voice takes them to be done, later when they seem to be in the
// middle of a sentence. Shorter, and they are cut off. Longer, and the agent feels slow. A bare "stop" waits least.
const DONE_QUIET_MS = 1_500
const PAUSE_QUIET_MS = 4_000
const STOP_QUIET_MS = 1_000
// The transcript runs a second or two behind: its words are whole once nothing was added for this long.
const SETTLE_MS = 1_000
const STOP_SETTLE_MS = 500
// Someone who neither made a sound nor was understood for this long has paused: the agent's lines can be said.
const PAUSE_MS = 2_500
// Where it goes on being loud after the voice took the user to be done, with not a word understood, that is noise, such as typing.
const DONE_NOISY_MS = 2_500
// Where the microphone is never quiet, the words go once nothing was added to the transcript for this long.
const NOISY_MS = 4_000
// Some voices give no words until the user has finished a line, so while one has none yet, they are taken to be talking for up to this long.
const WORDLESS_MS = 20_000
// A voice that answers small things itself has this long, while nobody speaks, to do that or hand them off. After that the agent gets them.
const DECIDE_MS = 3_000

export type Phase = "connecting" | "live" | "ended"

/** What Mouthpiece tells the client, as JSON text messages. */
export type CallEvent =
  | { type: "phase"; phase: Phase; voice?: string | null; error?: string; reason?: "quiet" }
  /** What the user is saying that the agent hasn't been given yet, as it is transcribed. */
  | { type: "heard"; text: string }
  /** The voice's current line, as it speaks; `done` once it finished or was cut off. */
  | { type: "voice"; text: string; done: boolean }
  | { type: "flush" }
  /** For a client agent: give the agent the user's words, with a note the user doesn't see, or stop its turn. */
  | { type: "request"; text: string; note: string; steer: boolean }
  | { type: "stop" }
  /** For a thread agent: what it is doing, and the thread a new-thread call started. */
  | { type: "agent"; status: "working" | "done" | "failed"; request?: string; step?: string }
  | { type: "thread"; threadId: string }

export interface CallClient {
  event(event: CallEvent): void
  audio(pcm: Uint8Array): void
  close(): void
}

/** What the user said that the voice answered by itself. */
export type Aside = { said: string; reply: string }

/** The agent the voice speaks for. What it does comes back through `Call.report`. */
export interface Agent {
  /** Who the agent is, said to it ("You are a coding agent working in …"): how the voice's prompt begins. */
  who: string
  /** The latest of its conversation with the user, oldest first: what the voice knows as the call starts. */
  history: Turn[]
  /** Whether it is in the middle of a turn as the call starts. */
  working: boolean
  /** Give the agent the user's words, with a note they don't see; `steer` when it is in the middle of a turn. */
  send(text: string, steer: boolean, note: string): Promise<void>
  /** Stop the agent's turn. It reports `stopped` once it has. */
  stop(): Promise<void>
}

export const AGENT_EVENTS = ["step", "note", "reply", "asks", "failed", "stopped"] as const
/** What the agent did: a step it started, a message on the way, its final reply, a question for the user, or how its turn ended otherwise. */
export type AgentEvent = { event: typeof AGENT_EVENTS[number]; text: string }

/** How much of the agent's work the user hears while it works: its messages on the way, each said in a sentence. */

export interface CallOptions {
  provider: VoiceProvider
  /** The voice to speak with: an id from the provider's status, or null for its default. */
  voice: string | null
  /** The user's own instructions on how to talk, or "". The voice follows them, and the agent what they say about when to speak up. */
  instructions: string
  /** A talk ends by itself after this long with nobody talking and the agent not at work. 0 for never. */
  quietMs: number
  /** It also ends after this long without a word from the user, spoken or typed, whatever the agent does. 0 for never. */
  awayMs: number
  agent: Agent
  client: CallClient
  /** Notes what went wrong in the plugin's log. Never what anyone said. */
  log: (message: string) => void
}

/** A line the user says, how many of its words the agent has been given, and what the voice handed off as its words, if it did. */
type Line = { id: string; text: string; sent: number; took: string | null }

export class Call {
  phase: Phase = "connecting"
  private readonly o: CallOptions
  private session: VoiceSession | null = null
  /** What the agent said that the voice hasn't. */
  private readonly lines = new Lines(() => this.session)
  private connecting: ReturnType<typeof setTimeout> | null = null
  private voice: string | null = null
  private level: Level | null = null
  /** What the voice hears and says, at its provider's rates. */
  private readonly toVoice: ReturnType<typeof between>
  private readonly fromVoice: ReturnType<typeof between>
  private readonly above = aboveRoom()
  private backlog = Buffer.alloc(0)
  private starved = true
  private clock: ReturnType<typeof setInterval> | null = null
  private nextFrameAt = 0
  /** The agent is in the middle of a turn. */
  private working: boolean
  /** The line the user is saying now, and their latest lines by id: one's end or hand-off can come after the next began. */
  private line: Line | null = null
  private recent = new Map<string, Line>()
  /** Whether the voice handed off any of what waits for the agent, and what it answered by itself, for the agent to know. */
  private handedOff = false
  private aside: Aside[] = []
  /** The agent knows it is being talked with. */
  private told = false
  /** What the user said that goes to the agent once they are quiet, and the timer that watches for it. */
  private held: string[] = []
  private quietTimer: ReturnType<typeof setTimeout> | null = null
  /** When the client's microphone last carried sound, and when the transcript last grew. */
  private loudAt = 0
  private heardAt = 0
  /** When the voice last took the user to be done with what they were saying. */
  private doneAt = 0
  /** The user said something the agent hasn't answered yet, and when the user last heard the voice. */
  private owed = false
  private playedAt = Date.now()
  private stoppedAt = 0
  /** When the user last wrote to the agent, or the talk went live. */
  private wroteAt = 0
  /** When the agent was last at work. */
  private workedAt = 0
  /** The agent asked the user something, and has done nothing since: it waits for them. */
  private asking = false
  /** How often the voice session was started. */
  private starts = 0
  /** The last message on the way that was said as an answer. An agent whose turn ends with no other gives it again as its reply. */
  private noted = ""
  /** What the user said, on its way to the agent. */
  private giving: Promise<unknown> = Promise.resolve()

  constructor(options: CallOptions) {
    this.o = options
    this.working = options.agent.working
    this.toVoice = between(SAMPLE_RATE, options.provider.hears ?? SAMPLE_RATE)
    this.fromVoice = between(options.provider.speaks ?? SAMPLE_RATE, SAMPLE_RATE)
  }

  /** Starts the voice session. */
  start() {
    if (this.phase !== "connecting" || this.session) return
    this.connecting = setTimeout(() => { if (this.phase === "connecting") void this.end("The voice didn't connect. Check your internet connection, then try again.") }, CONNECT_MS)
    this.startClock()
    this.open()
  }

  private open() {
    const { agent, provider, log } = this.o
    const start = ++this.starts
    const over = () => this.phase === "ended" || start !== this.starts
    const options: SessionOptions = {
      voice: this.o.voice,
      instructions: this.o.instructions,
      who: agent.who,
      history: agent.history.filter(({ text }) => text.trim()).map(({ role, text }) => ({ role, text: middleOut(text.trim(), MAX_TURN_CHARS) })),
      busy: () => this.working || this.held.length > 0,
      on: {
        live: (voice) => {
          if (over() || this.phase !== "connecting") return
          this.voice = voice
          this.level = new Level(`${provider.id} ${voice}`)
          this.playedAt = this.wroteAt = Date.now()
          this.setPhase("live")
        },
        ended: (error, retry) => {
          if (over()) return
          if (error) log(`The voice ended: ${error}`)
          // Once more, while the agent has been given nothing. The time to connect counts for both.
          if (retry && this.phase === "connecting" && start === 1) return this.open()
          void this.end(error)
        },
        heard: (line, text, done) => { if (!over()) this.heard(line, text, done) },
        took: (text) => { if (!over()) this.took(text) },
        answered: (reply) => { if (!over()) this.answered(reply) },
        cut: () => { if (!over()) this.o.client.event({ type: "flush" }) },
        audio: (pcm) => {
          if (over()) return
          if (this.fromVoice) pcm = this.fromVoice.push(pcm)
          if (loud(pcm)) {
            this.playedAt = Date.now()
            this.lines.sound()
          }
          this.o.client.audio(this.level?.apply(pcm) ?? pcm)
        },
        speaking: (text, done) => {
          if (over()) return
          this.lines.spoke(done)
          if (text) this.o.client.event({ type: "voice", text, done })
        },
      },
    }
    try { this.session = provider.open(options) } catch (error) { return void this.end(problem(error)) }
  }

  /** Raw microphone audio from the client. */
  audio(pcm: Uint8Array) {
    if (this.phase === "ended") return
    this.backlog = Buffer.concat([this.backlog, pcm])
    if (this.backlog.length > MAX_MIC_BACKLOG) this.backlog = this.backlog.subarray(this.backlog.length - MAX_MIC_BACKLOG)
  }

  /** The user wrote to the agent, so they are still there. */
  wrote() {
    this.wroteAt = Date.now()
  }

  /** What the agent did. Its progress is the voice's to know, and what it says is the voice's to speak. */
  report({ event, text }: AgentEvent) {
    if (this.phase === "ended") return
    text = text.trim()
    this.asking = event === "asks"
    switch (event) {
      case "step":
        this.working = true
        if (text) this.lines.know(`Now ${text.charAt(0).toLowerCase()}${text.slice(1)}`)
        return
      case "note": {
        // What the agent writes while it works. The first after the user spoke is its answer to them. The
        // rest is how the work is going, each said in a sentence: the agent is told how often to write, as it knows what matters.
        this.working = true
        if (!text) return
        if (this.owed) {
          this.noted = text
          return this.say(trim(text, MAX_RESULT_CHARS))
        }
        this.lines.add("brief", trim(text, 600))
        return
      }
      case "asks":
        // Asked now, while the agent's turn goes on: the user's answer reaches it like anything they say.
        if (text) this.say(trim(text, MAX_RESULT_CHARS), true)
        return
      case "reply":
        return this.finish(text === this.noted ? "" : trim(text, MAX_RESULT_CHARS))
      case "failed":
        return this.finish(`That failed${text ? `: ${trim(text, 500)}` : "."}`)
      case "stopped":
        return this.finish("Okay, I've stopped.")
    }
  }

  /** What the user said that the agent hasn't been given is not to reach it. */
  drop() {
    this.held = []
    this.aside = []
    this.line = null
  }

  /** Ends the call, with `error` when something went wrong, or because it was quiet for long. */
  async end(error?: string, reason?: "quiet") {
    if (this.phase === "ended") return
    // What the user said last still reaches the agent, also what only the voice answered. That is no answer to a question, though.
    const last = this.waiting()
    this.give()
    if (!last && this.aside.length && !this.asking) this.giving = Promise.all([this.giving, this.send("")])
    this.setPhase("ended", error, reason)
    if (this.clock) clearInterval(this.clock)
    if (this.quietTimer) clearTimeout(this.quietTimer)
    // Those last words may be starting a thread, which the client still hears of.
    await Promise.all([this.session?.close().catch(() => {}), this.giving])
    this.o.client.close()
  }

  private setPhase(phase: Phase, error?: string, reason?: "quiet") {
    this.phase = phase
    if (phase !== "connecting" && this.connecting) clearTimeout(this.connecting)
    this.o.client.event({ type: "phase", phase, ...(phase === "live" ? { voice: this.voice } : {}), ...(error ? { error } : {}), ...(reason ? { reason } : {}) })
  }

  // One frame every 20 ms of real time, of the user's audio or of silence: a voice model closes a call
  // that sends nothing. setInterval alone runs slow, which would let the user's audio queue up behind it.
  private startClock() {
    this.nextFrameAt = performance.now()
    this.clock = setInterval(() => {
      // Far behind, as after the computer slept: carry on from now, not through all the time missed.
      if (performance.now() - this.nextFrameAt > 1_000) this.nextFrameAt = performance.now()
      while (performance.now() >= this.nextFrameAt) {
        try {
          const frame = this.frame()
          this.session?.hear(this.toVoice?.push(frame) ?? frame)
          // Nor while their words are still on the way to the agent, which makes what it said before old news.
          if (this.phase === "live") this.lines.next(this.talking() || this.waiting() !== "")
        } catch (error) {
          // Another plugin's provider, and broken.
          this.o.log(`The voice failed: ${problem(error)}`)
          return void this.end(problem(error))
        }
        this.nextFrameAt += 20
      }
      this.watchQuiet()
    }, 5)
  }

  /** Whether the user is in the middle of saying something. */
  private talking() {
    if (!this.line || this.doneAt > this.heardAt) return false
    const now = Date.now()
    return now - Math.max(this.loudAt, this.heardAt) < PAUSE_MS && !(this.line.text && now - this.heardAt > NOISY_MS)
  }

  // Noise doesn't count as talking: only what was understood of the user, and what was played of the voice.
  private watchQuiet() {
    if (this.working && !this.asking) this.workedAt = Date.now()
    if (this.phase !== "live") return
    const { quietMs, awayMs } = this.o, now = Date.now()
    const idle = quietMs > 0 && now - Math.max(this.heardAt, this.playedAt, this.workedAt) > quietMs
    // Not while the voice is in the middle of saying something.
    const away = awayMs > 0 && now - Math.max(this.heardAt, this.wroteAt) > awayMs && now - this.playedAt > 2_000
    if (idle || away) void this.end(undefined, "quiet")
  }

  private frame() {
    if (this.backlog.length < FRAME_BYTES) this.starved = true
    else if (this.backlog.length >= MIC_PREBUFFER) this.starved = false
    if (this.starved) return SILENCE
    const pcm = this.backlog.subarray(0, FRAME_BYTES)
    this.backlog = this.backlog.subarray(FRAME_BYTES)
    if (this.above(level(pcm)) > 0.3 && loud(pcm, 1_500)) this.loudAt = Date.now()
    return pcm
  }

  // The user's line as it is transcribed. A line's end can come after they began the next.
  private heard(id: string, text: string, done: boolean) {
    let line = this.recent.get(id)
    if (!line) {
      if (this.line) this.hold(this.line)
      line = this.line = { id, text: "", sent: 0, took: null }
      this.recent.set(id, line)
      this.lines.userBegan()
      if (this.recent.size > RECENT_LINES) this.recent.delete(this.recent.keys().next().value!)
    }
    line.text = text
    if (line === this.line) this.heardAt = Date.now()
    if (done) {
      this.doneAt = Date.now()
      this.hold(line)
      if (line === this.line) this.line = null
      this.lines.userDone()
    }
    this.tellHeard()
    this.awaitQuiet()
  }

  // The voice handed off what the user said. Its account of their words is whole a second or more before
  // the transcript is, so that is what the agent is given. It can come after the user began their next
  // line, so it belongs to the latest line that has its words and that the agent has had none of. What
  // they add to the line after it goes the usual way.
  private took(request: string) {
    this.doneAt = Date.now()
    this.lines.userDone()
    const give = (line: Line) => {
      line.took = request
      this.held.push(before(line.text, request) + request)
    }
    const line = [...this.recent.values()].reverse().find((line) => fresh(line) && shares(line.text, request))
    if (line) {
      give(line)
    } else if (this.held.length && shares(this.held.at(-1)!, request)) {
      // The transcript was whole first, and already waits here.
    } else if (this.aside.length && shares(this.aside.at(-1)!.said, request)) {
      // It spoke first, and handed it off after all.
      this.aside.pop()
      this.held.push(request)
    } else if (this.line && fresh(this.line) && !words(this.line.text).length) {
      give(this.line)
    } else return
    this.handedOff = true
    this.tellHeard()
    this.awaitQuiet()
  }

  /** The voice answered by itself what the user said before. While the agent waits for the user's answer, that is still for the agent. */
  private answered(reply: string) {
    if (this.asking || this.handedOff || !this.held.length || isListening(reply)) return
    this.aside.push({ said: this.held.splice(0).join(" "), reply })
    this.tellHeard()
  }

  // The voice can take the user to be done just as they go on. So whatever they said waits here until
  // they have been quiet for long enough, and goes as one message.
  private awaitQuiet() {
    if (this.quietTimer || !this.waiting()) return
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null
      const quiet = Date.now() - this.loudAt, settled = Date.now() - this.heardAt
      const stop = isStop(this.waiting())
      const undecided = this.o.provider.answers && !this.handedOff && !stop && Date.now() - Math.max(this.doneAt, this.heardAt, this.playedAt) < DECIDE_MS
      const enough = stop ? STOP_QUIET_MS : this.doneAt > this.loudAt ? DONE_QUIET_MS : PAUSE_QUIET_MS
      const whole = !this.line || !ungiven(this.line) || settled >= (stop ? STOP_SETTLE_MS : SETTLE_MS)
      const noise = this.doneAt >= this.heardAt && Date.now() - this.doneAt >= (stop ? STOP_QUIET_MS : DONE_NOISY_MS)
      if (undecided) this.awaitQuiet()
      else if ((quiet >= enough && whole) || noise || settled >= (this.line && !this.line.text ? WORDLESS_MS : NOISY_MS)) this.give()
      else this.awaitQuiet()
    }, 100)
  }

  /** What the user said that the agent hasn't been given. */
  private waiting() {
    return [...this.held, this.line ? ungiven(this.line) : ""].filter(Boolean).join(" ")
  }

  private tellHeard() {
    this.o.client.event({ type: "heard", text: this.waiting() })
  }

  /** Keeps what is left of a line for the agent. */
  private hold(line: Line) {
    const rest = ungiven(line)
    // Counted in words, since the finished line is punctuated differently from the one heard so far.
    line.sent = Math.max(line.sent, spoken(line.text).length)
    if (rest) this.held.push(rest)
  }

  /** The agent is given all that the user has said by now. */
  private give() {
    if (this.line) this.hold(this.line)
    const text = this.held.splice(0).join(" ")
    this.handedOff = false
    if (!text) return
    this.tellHeard()
    this.giving = Promise.all([this.giving, this.send(text)])
  }

  // The agent gets what the user said, as they said it, the way a typed message would read. What the voice answered by
  // itself comes first, so that the conversation shows all they said. An answer to the agent's question comes alone: a
  // client may match it with the choices.
  private async send(text: string) {
    if (isStop(text)) {
      this.lines.clear()
      // Only its work can be stopped. With none under way they mean the voice, which has stopped already.
      if (this.working) await this.stopAgent()
      return
    }
    const steer = this.working
    this.working = true
    this.owed = true
    this.lines.moveOn()
    this.lines.unsettle()
    const aside = this.asking ? [] : this.aside.splice(0)
    try {
      await this.o.agent.send([...aside.map(({ said }) => said), text].filter(Boolean).join("\n"), steer, spokenNote(this.told, aside, this.o.instructions))
      this.told = true
    } catch (error) {
      if (this.phase === "ended") return this.o.log(`The user's last words didn't reach the agent: ${problem(error)}`)
      const failure = `That didn't reach me: ${problem(error)}`
      // The agent is still on the turn a steer was meant for.
      if (steer) this.say(failure)
      else this.finish(failure)
    }
  }

  /** A line of the agent's for the voice to say: its answer to the user, or a question, which is said whole. */
  private say(text: string, asks = false) {
    this.owed = false
    this.lines.add(!asks && words(text).length > LONG_WORDS ? "shorten" : "say", text, asks)
  }

  /** The agent's turn is over: its last word, if it has one, and the voice stops waiting. */
  private finish(text: string) {
    this.working = false
    this.owed = false
    this.noted = ""
    if (text) this.say(text)
    this.lines.settle(!text)
  }

  private async stopAgent() {
    // Said twice, or heard twice: once is enough.
    if (Date.now() - this.stoppedAt < 5_000) return
    this.stoppedAt = Date.now()
    try {
      await this.o.agent.stop()
    } catch (error) {
      if (this.phase !== "ended") this.say(`I couldn't stop: ${problem(error)}`)
    }
  }
}

const SILENCE = Buffer.alloc(FRAME_BYTES)

/** Whether the agent has had nothing of this line. */
const fresh = (line: Line) => line.sent === 0 && line.took === null

/** What the agent hasn't been given of a line. */
function ungiven({ text, sent, took }: Line) {
  const all = spoken(text)
  if (took !== null) {
    // Given up to the last two words handed off, wherever the transcript has them: it may have more words before them,
    // or not have come that far. It may also write them another way, "5" for "five": then up to the last one, if that is
    // about where it should be, or else as many words as were handed off. The agent may get a word twice, but misses none.
    const asked = plain(took), heard = plain(text), about = asked.length - 4
    const two = find(heard, asked.slice(-2), about), one = find(heard, asked.slice(-1), about)
    sent = Math.max(sent, two >= 0 ? two + Math.min(2, asked.length) : one >= 0 && one < asked.length + 3 ? one + 1 : asked.length)
  }
  return all[sent] ? text.slice(all[sent].at).trim() : ""
}

/** What a line has before the first two words handed off: now and then the voice hands off only the end of what was said. */
function before(text: string, request: string) {
  const at = find(plain(text), plain(request).slice(0, 2))
  return at > 0 ? text.slice(0, spoken(text)[at].at).trimStart() : ""
}

/** The words of a text as they compare, one for each that `spoken` finds. */
const plain = (text: string) => spoken(text).map(({ word }) => words(word).join(""))

/** Where `some` words come in `all`, from `start` on, or -1. */
const find = (all: string[], some: string[], start = 0) =>
  some.length ? all.findIndex((_, i) => i >= start && some.every((word, j) => all[i + j] === word)) : -1

/** Whether a line as transcribed so far has the words of `request`, the voice model's account of it. */
function shares(text: string, request: string) {
  const heard = new Set(words(text)), asked = words(request)
  return asked.length > 0 && asked.filter((word) => heard.has(word)).length >= asked.length / 2
}

/** "Stop", "cancel that", "stop the agent": the user wants the agent's work stopped. */
function isStop(text: string) {
  return /^(please )?(stop|cancel)( (it|that|this|now|the agent|working))?( please)?$/.test(words(text).join(" "))
}

/** "Mm-hmm", "okay, go on": the voice only shows that it listens, often while the user pauses, and has answered nothing. */
function isListening(reply: string) {
  return /^((m+|h+m+|m+h+m+|uh huh|ok|okay|right|i see|got it|gotcha|go on|go ahead|i m listening)( |$))+$/.test(words(reply).join(" "))
}
